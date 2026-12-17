"use strict";

const crypto = require("crypto");

const Config = require("../config");
const Validation = require("../config/validation");
const Posts = require("../nodebb/posts");
const Indexer = require("./indexer");
const Qdrant = require("./qdrant");
const OperationLock = require("./operation-lock");

const RETRY_DELAY_MS = 500;

let running = false;
let releaseOperation = null;
let dirty = new Set();
let failures = new Map();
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
        attempts: 0,
        maxRetries: 0,
        errors: [],
        oldCollection: null,
        newCollection: null,
        oldDimensions: null,
        newDimensions: null,
        startedAt: null,
        finishedAt: null,
        lastError: null,
        currentPid: null,
        currentStage: null,
        cleanupWarning: null
    };
}

function getStatus() {
    return {
        ...state,
        errors: state.errors.map(error => ({ ...error }))
    };
}

function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}

function recordFatalError(error) {
    const message = errorMessage(error);
    state.lastError = message;
    state.errors.push({
        pid: null,
        stage: state.phase || "bootstrap",
        attempts: 1,
        message
    });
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

function createCollectionName(base) {
    const prefix = String(base || "nodebb_knowledge")
        .replace(/[^a-zA-Z0-9_-]/g, "_")
        .slice(0, 160);

    return prefix + "_bootstrap_" + Date.now() + "_" +
        crypto.randomBytes(6).toString("hex");
}

function addDirty(pid) {
    const id = Number(pid);

    if (Number.isSafeInteger(id) && id > 0) {
        dirty.add(id);
    }
}

function refreshFailureCount() {
    state.failed = failures.size;
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function indexTargetPost(pid, target) {
    state.currentPid = pid;
    let currentStage = "starting";
    state.currentStage = currentStage;

    try {
        const indexed = await Indexer.indexPost(pid, {
            collection: target.collection,
            dimensions: target.dimensions,
            track: false,
            onStage: stage => {
                currentStage = stage || "indexing";
                state.currentStage = currentStage;
            }
        });

        if (indexed) {
            state.indexed += 1;
        } else {
            state.skipped += 1;
        }

        failures.delete(pid);
        refreshFailureCount();

        return indexed;
    } catch (error) {
        if (error && typeof error === "object" && !error.stage) {
            error.stage = currentStage;
        }
        throw error;
    } finally {
        state.currentPid = null;
        state.currentStage = null;
    }
}

async function indexWithRetries(pid, target) {
    let lastFailure = null;
    let lastStage = "indexing";
    const maxAttempts = state.maxRetries + 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        state.attempts += 1;
        state.currentPid = pid;
        state.currentStage = "starting";

        try {
            return await indexTargetPost(pid, target);
        } catch (error) {
            lastFailure = error;
            lastStage = error && error.stage
                ? error.stage
                : state.currentStage || "indexing";

            if (attempt < maxAttempts) {
                await sleep(RETRY_DELAY_MS);
            }
        } finally {
            state.currentPid = null;
            state.currentStage = null;
        }
    }

    const failure = {
        pid,
        stage: lastStage,
        attempts: maxAttempts,
        message: errorMessage(lastFailure)
    };

    failures.set(pid, failure);
    refreshFailureCount();

    console.error(
        "[NodeBB Integration] bootstrap failed for post " + pid +
        " at " + failure.stage + " after " + failure.attempts +
        " attempts: " + failure.message
    );

    return false;
}

async function replayDirty(target) {
    while (dirty.size > 0) {
        const batch = [...dirty];
        dirty.clear();

        state.phase = "synchronizing";

        for (const pid of batch) {
            await indexWithRetries(pid, target);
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
        Indexer.beginWriteBarrier();
        return;
    }
}

async function cleanupInactiveTarget(collection) {
    if (!collection) {
        return;
    }

    try {
        await Qdrant.deleteCollection(collection);
    } catch (error) {
        state.cleanupWarning = errorMessage(error);
    }
}

async function run() {
    let originalSettings = null;
    let targetCreated = false;
    let tracking = false;
    let barrier = false;
    let preserveTarget = false;

    dirty = new Set();
    failures = new Map();

    try {
        state.phase = "preparing";

        originalSettings = await Config.get();

        const oldCollection = originalSettings.collection;
        const oldDimensions = originalSettings.embeddingDimensions;
        const dimensions = Validation.validateEmbeddingDimensions(
            originalSettings.embeddingTargetDimensions
        );
        const maxRetries = Validation.validateBootstrapRetries(
            originalSettings.bootstrapMaxRetries
        );

        if (
            typeof originalSettings.embeddingModel !== "string" ||
            !originalSettings.embeddingModel.trim()
        ) {
            throw new Error("Embedding model is not configured");
        }

        if (typeof oldCollection !== "string" || !oldCollection.trim()) {
            throw new Error("Active Qdrant collection is not configured");
        }

        state.oldCollection = oldCollection;
        state.oldDimensions = oldDimensions;
        state.newDimensions = dimensions;
        state.maxRetries = maxRetries;

        // Verify Qdrant connectivity. The active collection itself
        // is allowed not to exist during the first bootstrap.
        await Qdrant.getCollectionInfo(oldCollection);

        const newCollection = createCollectionName(oldCollection);
        state.newCollection = newCollection;

        state.phase = "creating_collection";
        await Qdrant.createCollection(newCollection, dimensions);
        targetCreated = true;

        const target = {
            collection: newCollection,
            dimensions
        };

        // Track changes before taking the snapshot.
        Indexer.setDirtyTracker(addDirty);
        tracking = true;

        state.phase = "snapshot";
        const pids = normalizePostIds(await Posts.getAllPostIds());

        state.total = pids.length;
        state.phase = "indexing";

        for (const pid of pids) {
            await indexWithRetries(pid, target);
            state.processed += 1;
        }

        await replayDirty(target);
        await synchronizeBeforeSwitch(target);

        barrier = true;
        state.phase = "switching";

        await Config.commitEmbeddingMigration({
            collection: newCollection,
            dimensions
        });

        // Normal writes are held behind the barrier. Replay all events
        // captured during the settings commit before releasing it.
        await replayDirty(target);

        // Keep these synchronous and adjacent to avoid a tracking gap.
        Indexer.setDirtyTracker(null);
        tracking = false;
        Indexer.endWriteBarrier();
        barrier = false;

        state.status = failures.size > 0
            ? "completed_with_errors"
            : "completed";
        state.phase = "finished";
        state.errors = [...failures.values()].map(error => ({ ...error }));
    } catch (error) {
        recordFatalError(error);

        let activeSettings = null;

        try {
            activeSettings = await Config.get();
        } catch (readError) {
            recordFatalError(readError);
        }

        const originalIsActive = Boolean(
            originalSettings &&
            activeSettings &&
            activeSettings.collection === originalSettings.collection &&
            activeSettings.embeddingDimensions === originalSettings.embeddingDimensions
        );

        if (targetCreated && !originalIsActive) {
            if (!originalSettings || !activeSettings) {
                preserveTarget = true;
            } else {
                try {
                    await Config.commitEmbeddingMigration({
                        collection: originalSettings.collection,
                        dimensions: originalSettings.embeddingDimensions
                    });

                    const restoredSettings = await Config.get();
                    const originalRestored = Boolean(
                        restoredSettings &&
                        restoredSettings.collection === originalSettings.collection &&
                        restoredSettings.embeddingDimensions === originalSettings.embeddingDimensions
                    );

                    if (!originalRestored) {
                        recordFatalError(
                            new Error("Could not verify restoration of the original embedding configuration")
                        );
                        preserveTarget = true;
                    }
                } catch (rollbackError) {
                    recordFatalError(rollbackError);
                    preserveTarget = true;
                }
            }
        }

        if (tracking) {
            Indexer.setDirtyTracker(null);
            tracking = false;
        }

        if (barrier) {
            Indexer.endWriteBarrier();
            barrier = false;
        }

        if (targetCreated && !preserveTarget) {
            await cleanupInactiveTarget(state.newCollection);
        }

        state.status = preserveTarget ? "failed_rollback" : "failed";
        state.phase = "finished";
        state.errors = [
            ...state.errors,
            ...[...failures.values()].map(error => ({ ...error }))
        ];
    } finally {
        if (tracking) {
            Indexer.setDirtyTracker(null);
        }

        if (barrier) {
            Indexer.endWriteBarrier();
        }

        state.failed = failures.size;
        state.finishedAt = new Date().toISOString();
        running = false;

        releaseOperation?.();
        releaseOperation = null;
    }
}

function start() {
    if (running) {
        throw new Error("An embedding bootstrap is already running");
    }

    releaseOperation = OperationLock.acquire("bootstrap");
    running = true;

    state = createInitialState();
    state.status = "running";
    state.phase = "starting";
    state.startedAt = new Date().toISOString();

    run().catch(error => {
        recordFatalError(error);
        state.status = "failed";
        state.phase = "finished";
        state.finishedAt = new Date().toISOString();
        running = false;
        releaseOperation?.();
        releaseOperation = null;
    });

    return getStatus();
}

function isRunning() {
    return running;
}

module.exports = {
    start,
    getStatus,
    isRunning
};
