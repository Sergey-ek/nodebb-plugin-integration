"use strict";

const crypto = require("crypto");

const Config = require("../config");
const Validation = require("../config/validation");
const Posts = require("../nodebb/posts");
const Indexer = require("./indexer");
const Qdrant = require("./qdrant");
const Reindex = require("./reindex");
const OperationLock = require("./operation-lock");

const PAGE_SIZE = 256;

let running = false;
let releaseOperation = null;
let dirty = new Set();

let state = createInitialState();

function createInitialState() {
    return {
        status: "idle",
        phase: "idle",
        total: 0,
        processed: 0,
        indexed: 0,
        skipped: 0,
        failed: 0,
        replayed: 0,
        errors: [],
        stageTimings: {},
        oldCollection: null,
        newCollection: null,
        oldDimensions: null,
        newDimensions: null,
        startedAt: null,
        finishedAt: null,
        lastError: null,
        lastFailure: null,
        currentPid: null,
        currentStage: null,
        cleanupWarning: null
    };
}

function getStatus() {
    return {
        ...state,
        errors: [...state.errors]
    };
}

function setError(error) {
    const message = error instanceof Error
        ? error.message
        : String(error);

    state.lastError = message;
    state.errors.push(message);

    if (error && typeof error === "object" && error.pid != null) {
        state.lastFailure = {
            pid: error.pid,
            stage: error.stage || null,
            durationMs: Number.isFinite(error.durationMs)
                ? error.durationMs
                : null,
            message: error.originalMessage || message
        };
    }
}

function createCollectionName(base) {
    return `${base}_migrating_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
}

function getCollectionDimensions(info) {
    const vectors = info?.config?.params?.vectors;

    if (
        !vectors ||
        !Number.isSafeInteger(vectors.size) ||
        vectors.size < 1
    ) {
        throw new Error(
            "Existing Qdrant collection has an unsupported vector configuration"
        );
    }

    if (vectors.distance !== "Cosine") {
        throw new Error(
            "Existing Qdrant collection must use Cosine distance"
        );
    }

    return vectors.size;
}

function normalizePostIds(pids) {
    if (!Array.isArray(pids)) {
        throw new TypeError("Post ID snapshot must be an array");
    }

    return [
        ...new Set(
            pids
                .map(Number)
                .filter(pid => Number.isSafeInteger(pid) && pid > 0)
        )
    ];
}

function addDirty(pid) {
    const id = Number(pid);

    if (Number.isSafeInteger(id) && id > 0) {
        dirty.add(id);
    }
}

async function indexTargetPost(pid, target) {
    state.currentPid = pid;
    state.currentStage = "starting";

    try {
        const indexed = await Indexer.indexPost(pid, {
            collection: target.collection,
            dimensions: target.dimensions,
            track: false,
            onStage: (stage, durationMs) => {
                state.currentStage = stage;

                if (Number.isFinite(durationMs)) {
                    const stats = state.stageTimings[stage] || {
                        count: 0,
                        totalMs: 0,
                        maxMs: 0,
                        lastMs: 0
                    };

                    stats.count += 1;
                    stats.totalMs += durationMs;
                    stats.maxMs = Math.max(stats.maxMs, durationMs);
                    stats.lastMs = durationMs;
                    state.stageTimings[stage] = stats;
                }
            }
        });

        if (indexed) {
            state.indexed += 1;
        } else {
            state.skipped += 1;
        }

        return indexed;
    } catch (error) {
        state.failed += 1;

        const failure = error instanceof Error
            ? error
            : new Error(String(error));

        if (failure.pid == null) {
            failure.pid = pid;
        }
        if (!failure.stage) {
            failure.stage = state.currentStage || "indexing";
        }
        if (!Number.isFinite(failure.durationMs)) {
            failure.durationMs = null;
        }

        throw failure;
    } finally {
        state.currentPid = null;
        state.currentStage = null;
    }
}

async function replayDirty(target) {
    while (dirty.size > 0) {
        const batch = [...dirty];
        dirty.clear();

        state.phase = "synchronizing";

        for (const pid of batch) {
            await indexTargetPost(pid, target);
            state.replayed += 1;
        }
    }
}

async function synchronizeBeforeSwitch(target) {
    while (true) {
        await Indexer.waitForIdle();

        if (dirty.size > 0) {
            await replayDirty(target);
            continue;
        }

        // No await between the empty check and barrier activation.
        // New events will now wait outside the per-post operation queue.
        Indexer.beginWriteBarrier();
        return;
    }
}

async function run(dimensions) {
    let originalSettings = null;
    let targetCreated = false;
    let tracking = false;
    let barrier = false;
    let targetMustBePreserved = false;

    dirty = new Set();

    try {
        state.phase = "preparing";

        originalSettings = await Config.get();

        const oldCollection = originalSettings.collection;
        const oldDimensions = originalSettings.embeddingDimensions;

        state.oldCollection = oldCollection;
        state.oldDimensions = oldDimensions;
        state.newDimensions = dimensions;

        const oldInfo = await Qdrant.getCollectionInfo(oldCollection);
        const detectedOldDimensions = oldInfo
            ? getCollectionDimensions(oldInfo)
            : oldDimensions;

        state.oldDimensions = detectedOldDimensions;

        if (oldInfo && dimensions === detectedOldDimensions) {
            throw new Error(
                "Requested dimensions already match the active Qdrant collection"
            );
        }

        const newCollection = createCollectionName(oldCollection);

        state.newCollection = newCollection;

        await Qdrant.createCollection(newCollection, dimensions);
        targetCreated = true;

        const target = {
            collection: newCollection,
            dimensions
        };

        // Start tracking before taking the post snapshot.
        Indexer.setDirtyTracker(addDirty);
        tracking = true;

        state.phase = "snapshot";

        const pids = normalizePostIds(await Posts.getAllPostIds());

        state.total = pids.length;
        state.phase = "indexing";

        for (const pid of pids) {
            await indexTargetPost(pid, target);
            state.processed += 1;
        }

        // Replay changes made during snapshot indexing, then drain all
        // already-started normal writes before activating the final barrier.
        await replayDirty(target);
        await synchronizeBeforeSwitch(target);

        barrier = true;
        state.phase = "switching";

        await Config.commitEmbeddingMigration({
            collection: newCollection,
            dimensions
        });

        // Events arriving during the settings write are tracked and held
        // behind the barrier. Apply their latest state to the new collection.
        await replayDirty(target);

        // These operations must be synchronous and adjacent: no event can
        // slip between the final empty check and release of the barrier.
        Indexer.setDirtyTracker(null);
        tracking = false;

        Indexer.endWriteBarrier();
        barrier = false;

        state.phase = "cleanup";

        if (oldCollection !== newCollection) {
            try {
                await Qdrant.deleteCollection(oldCollection);
            } catch (error) {
                state.cleanupWarning = error instanceof Error
                    ? error.message
                    : String(error);
            }
        }

        state.status = state.cleanupWarning
            ? "completed_with_cleanup_warning"
            : "completed";

        state.phase = "finished";
    } catch (error) {
        setError(error);

        // If the settings write failed after persisting, detect that case.
        // If the new collection became active, attempt to restore the exact
        // previous settings before allowing queued normal writes to continue.
        let activeSettings = null;

        try {
            activeSettings = await Config.get();
        } catch (readError) {
            setError(readError);
        }

        const targetIsActive = Boolean(
            state.newCollection &&
            activeSettings &&
            activeSettings.collection === state.newCollection &&
            activeSettings.embeddingDimensions === state.newDimensions
        );

        if (targetIsActive && originalSettings) {
            try {
                await Config.commitEmbeddingMigration({
                    collection: originalSettings.collection,
                    dimensions: originalSettings.embeddingDimensions
                });
            } catch (rollbackError) {
                setError(rollbackError);
                targetMustBePreserved = true;
            }
        } else if (
            state.newCollection &&
            !activeSettings
        ) {
            // We cannot safely determine which collection is active.
            targetMustBePreserved = true;
        }

        if (tracking) {
            Indexer.setDirtyTracker(null);
            tracking = false;
        }

        if (barrier) {
            Indexer.endWriteBarrier();
            barrier = false;
        }

        if (targetCreated && !targetMustBePreserved) {
            try {
                await Qdrant.deleteCollection(state.newCollection);
            } catch (cleanupError) {
                state.cleanupWarning = cleanupError instanceof Error
                    ? cleanupError.message
                    : String(cleanupError);
            }
        }

        state.status = targetMustBePreserved
            ? "failed_rollback"
            : "failed";

        state.phase = "finished";
    } finally {
        if (tracking) {
            Indexer.setDirtyTracker(null);
        }

        if (barrier) {
            Indexer.endWriteBarrier();
        }

        state.finishedAt = new Date().toISOString();
        running = false;
        releaseOperation?.();
        releaseOperation = null;
    }
}

function start(options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
        throw new TypeError("Migration options must be an object");
    }

    if (running) {
        throw new Error("An embedding migration is already running");
    }

    if (Reindex.isRunning()) {
        throw new Error("A full reindex is already running");
    }

    const dimensions = Validation.validateEmbeddingDimensions(
        options.dimensions
    );

    releaseOperation = OperationLock.acquire("migration");
    running = true;

    state = createInitialState();
    state.status = "running";
    state.phase = "starting";
    state.newDimensions = dimensions;
    state.startedAt = new Date().toISOString();

    run(dimensions).catch(error => {
        setError(error);
        state.status = "failed";
        state.phase = "finished";
        state.finishedAt = new Date().toISOString();
        running = false;
        releaseOperation?.();
        releaseOperation = null;
    });

    return getStatus();
}

async function getInfo() {
    const settings = await Config.get();

    const result = {
        collection: settings.collection,
        configuredDimensions: settings.embeddingDimensions,
        dimensions: settings.embeddingDimensions || 1536,
        source: "settings",
        qdrantAvailable: false,
        collectionExists: false,
        indexedPosts: null,
        warning: null
    };

    try {
        const info = await Qdrant.getCollectionInfo(settings.collection);
        result.qdrantAvailable = true;

        if (info) {
            result.collectionExists = true;
            result.dimensions = getCollectionDimensions(info);
            result.source = "qdrant";
            result.indexedPosts = await Qdrant.countPosts(settings.collection);
        }
    } catch (error) {
        result.warning = error instanceof Error
            ? error.message
            : String(error);
    }

    return result;
}

function isRunning() {
    return running;
}

module.exports = {
    start,
    getStatus,
    getInfo,
    isRunning
};
