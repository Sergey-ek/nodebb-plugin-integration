"use strict";

const crypto = require("crypto");

const Config = require("../config");
const Posts = require("../nodebb/posts");
const Topics = require("../nodebb/topics");
const Embeddings = require("./embeddings");
const Qdrant = require("./qdrant");

const postOperations = new Map();

let dirtyTracker = null;
let writeBarrier = null;
let releaseWriteBarrier = null;

function createId(pid) {
    const hash = crypto
        .createHash("sha256")
        .update(`nodebb-post:${pid}`)
        .digest();

    hash[6] = (hash[6] & 0x0f) | 0x50;
    hash[8] = (hash[8] & 0x3f) | 0x80;

    const hex = hash.toString("hex");

    return [
        hex.slice(0, 8),
        hex.slice(8, 12),
        hex.slice(12, 16),
        hex.slice(16, 20),
        hex.slice(20, 32)
    ].join("-");
}

function normalizeOptions(options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
        throw new TypeError("Indexer options must be an object");
    }

    const result = {};

    if (options.collection !== undefined) {
        if (
            typeof options.collection !== "string" ||
            !options.collection.trim()
        ) {
            throw new TypeError("Invalid Qdrant collection name");
        }

        result.collection = options.collection.trim();
    }

    if (options.dimensions !== undefined) {
        if (
            !Number.isSafeInteger(options.dimensions) ||
            options.dimensions < 1
        ) {
            throw new TypeError("Invalid embedding dimensions");
        }

        result.dimensions = options.dimensions;
    }

    if (options.track !== undefined) {
        result.track = options.track !== false;
    }

    if (options.timeout !== undefined) {
        result.timeout = require("../config/validation").validateEmbeddingTimeout(options.timeout);
    }

    if (options.onStage !== undefined) {
        if (typeof options.onStage !== "function") {
            throw new TypeError("Indexer onStage must be a function");
        }
        result.onStage = options.onStage;
    }

    return result;
}

function trackPost(pid, options) {
    if (options.track !== false && dirtyTracker) {
        dirtyTracker(pid);
    }
}

function setDirtyTracker(callback) {
    if (callback !== null && typeof callback !== "function") {
        throw new TypeError("Dirty tracker must be a function or null");
    }

    dirtyTracker = callback;
}

function enqueuePostOperation(pid, operation) {
    const previous = postOperations.get(pid) || Promise.resolve();
    const current = previous.catch(() => {}).then(operation);

    postOperations.set(pid, current);

    return current.finally(() => {
        if (postOperations.get(pid) === current) {
            postOperations.delete(pid);
        }
    });
}

function enqueueTrackedOperation(pid, options, operation) {
    if (options.track !== false && writeBarrier) {
        return writeBarrier.then(
            () => enqueuePostOperation(pid, operation)
        );
    }

    return enqueuePostOperation(pid, operation);
}

async function waitForIdle() {
    while (postOperations.size > 0) {
        const pending = [...postOperations.values()];
        await Promise.all(pending.map(operation => operation.catch(() => {})));
        await Promise.resolve();
    }
}

function beginWriteBarrier() {
    if (writeBarrier) {
        throw new Error("Indexer write barrier is already active");
    }

    writeBarrier = new Promise(resolve => {
        releaseWriteBarrier = resolve;
    });
}

function endWriteBarrier() {
    if (!writeBarrier) {
        return false;
    }

    const release = releaseWriteBarrier;
    writeBarrier = null;
    releaseWriteBarrier = null;
    release();

    return true;
}

async function deletePostPoint(pid, options = {}) {
    const target = {};

    if (options.collection !== undefined) {
        target.collection = options.collection;
    }

    if (options.dimensions !== undefined) {
        target.dimensions = options.dimensions;
    }

    await Qdrant.deletePoints(
        [createId(pid)],
        Object.keys(target).length ? target : undefined
    );

    return true;
}

async function removePost(postOrPid, rawOptions = {}) {
    const pid = Number(
        typeof postOrPid === "object"
            ? postOrPid?.pid
            : postOrPid
    );

    if (!Number.isSafeInteger(pid) || pid <= 0) {
        return false;
    }

    const options = normalizeOptions(rawOptions);

    trackPost(pid, options);

    return enqueueTrackedOperation(
        pid,
        options,
        () => deletePostPoint(pid, options)
    );
}

async function indexPost(postOrPid, rawOptions = {}) {
    const pid = Number(
        typeof postOrPid === "object"
            ? postOrPid?.pid
            : postOrPid
    );

    if (!Number.isSafeInteger(pid) || pid <= 0) {
        throw new TypeError("Invalid post ID");
    }

    const options = normalizeOptions(rawOptions);

    trackPost(pid, options);

    return enqueueTrackedOperation(
        pid,
        options,
        () => indexPostUnlocked(pid, options)
    );
}

async function runStage(pid, stage, operation, onStage) {
    const reportStage = durationMs => {
        if (typeof onStage !== "function") {
            return;
        }

        try {
            onStage(stage, durationMs);
        } catch {
            // Diagnostic callbacks must never interrupt indexing.
        }
    };

    reportStage();

    const startedAt = Date.now();

    try {
        const result = await operation();
        reportStage(Date.now() - startedAt);
        return result;
    } catch (error) {
        const durationMs = Date.now() - startedAt;
        reportStage(durationMs);
        const originalMessage = error instanceof Error
            ? error.message
            : String(error);

        const wrapped = new Error(
            `Post ${pid} [${stage}] failed after ${durationMs}ms: ${originalMessage}`
        );

        wrapped.pid = pid;
        wrapped.stage = stage;
        wrapped.durationMs = durationMs;
        wrapped.originalMessage = originalMessage;
        wrapped.cause = error;

        throw wrapped;
    }
}

async function indexPostUnlocked(pid, options = {}) {
    const removePoint = () => runStage(
        pid,
        "qdrant_delete",
        () => deletePostPoint(pid, options),
        options.onStage
    );

    const meta = await runStage(
        pid,
        "post_metadata",
        () => Posts.getPostMeta(pid),
        options.onStage
    );

    if (!meta) {
        await removePoint();
        return false;
    }

    if (meta.deleted === true || Number(meta.deleted) === 1) {
        await removePoint();
        return false;
    }

    const { tid, uid } = await runStage(
        pid,
        "post_validation",
        async () => {
            const tid = Number(meta.tid);
            const uid = Number(meta.uid);

            if (
                !Number.isSafeInteger(tid) || tid <= 0 ||
                !Number.isSafeInteger(uid) || uid < 0
            ) {
                throw new Error("Invalid post metadata for post " + pid);
            }

            return { tid, uid };
        },
        options.onStage
    );

    const topic = await runStage(
        pid,
        "topic",
        () => Topics.getTopic(tid),
        options.onStage
    );

    if (!topic || topic.deleted === true || Number(topic.deleted) === 1) {
        await removePoint();
        return false;
    }

    const settings = await runStage(
        pid,
        "config",
        () => Config.get(),
        options.onStage
    );

    const dimensions = options.dimensions ?? settings.embeddingDimensions;
    const cid = Number(topic.cid);

    if (
        !Number.isSafeInteger(cid) ||
        cid <= 0 ||
        (
            Array.isArray(settings.excludedCategories) &&
            settings.excludedCategories.includes(cid)
        )
    ) {
        await removePoint();
        return false;
    }

    const content = await runStage(
        pid,
        "post_content",
        () => Posts.getPostContent(pid),
        options.onStage
    );

    const post = { ...meta, ...content };
    const text = await runStage(
        pid,
        "prepare_post",
        () => Embeddings.preparePost(post),
        options.onStage
    );

    if (!text) {
        await removePoint();
        return false;
    }

    const vector = await runStage(
        pid,
        "embeddings",
        () => Embeddings.create(
            text,
            {
                ...(options.dimensions !== undefined ? { dimensions } : {}),
                ...(options.timeout !== undefined ? { timeout: options.timeout } : {})
            }
        ),
        options.onStage
    );

    await runStage(
        pid,
        "embedding_validation",
        async () => {
            if (
                !Array.isArray(vector) ||
                vector.length !== dimensions ||
                !vector.every(Number.isFinite)
            ) {
                throw new Error("Invalid embedding returned for post " + pid);
            }
        },
        options.onStage
    );

    const target = {};

    if (options.collection !== undefined) {
        target.collection = options.collection;
    }

    if (options.dimensions !== undefined) {
        target.dimensions = dimensions;
    }

    await runStage(
        pid,
        "qdrant_ensure",
        () => Qdrant.ensureCollection(
            Object.keys(target).length ? target : undefined
        ),
        options.onStage
    );

    await runStage(
        pid,
        "qdrant_upsert",
        () => Qdrant.upsert(
            [
                {
                    id: createId(pid),
                    vector,
                    payload: {
                        type: "post",
                        pid,
                        tid,
                        uid,
                        cid,
                        timestamp: Number.isFinite(Number(meta.timestamp))
                            ? Number(meta.timestamp)
                            : 0,
                        title: typeof topic.title === "string"
                            ? topic.title
                            : "",
                        url: "/post/" + pid
                    }
                }
            ],
            Object.keys(target).length ? target : undefined
        ),
        options.onStage
    );

    return true;
}

async function updatePostMetadata(pid, pointId, rawOptions = {}) {
    pid = Number(pid);

    if (!Number.isSafeInteger(pid) || pid <= 0) {
        throw new TypeError("Invalid post ID");
    }

    if (
        !(
            (typeof pointId === "string" && pointId.length > 0) ||
            (Number.isSafeInteger(pointId) && pointId >= 0)
        )
    ) {
        throw new TypeError("Invalid Qdrant point ID");
    }

    const options = normalizeOptions(rawOptions);

    return enqueuePostOperation(pid, async () => {
        const skipped = reason => ({
            updated: false,
            skipped: true,
            reason
        });

        const meta = await runStage(
            pid,
            "metadata_post",
            () => Posts.getPostMeta(pid),
            options.onStage
        );

        if (!meta || meta.deleted === true || Number(meta.deleted) === 1) {
            return skipped("post_missing_or_deleted");
        }

        const tid = Number(meta.tid);
        const uid = Number(meta.uid);

        if (
            !Number.isSafeInteger(tid) || tid <= 0 ||
            !Number.isSafeInteger(uid) || uid < 0
        ) {
            return skipped("invalid_post_metadata");
        }

        const topic = await runStage(
            pid,
            "metadata_topic",
            () => Topics.getTopic(tid),
            options.onStage
        );

        if (
            !topic ||
            topic.deleted === true ||
            Number(topic.deleted) === 1
        ) {
            return skipped("topic_missing_or_deleted");
        }

        const cid = Number(topic.cid);

        if (!Number.isSafeInteger(cid) || cid <= 0) {
            return skipped("invalid_topic_category");
        }

        const payload = {
            type: "post",
            pid,
            tid,
            uid,
            cid,
            timestamp: Number.isFinite(Number(meta.timestamp))
                ? Number(meta.timestamp)
                : 0,
            title: typeof topic.title === "string"
                ? topic.title
                : "",
            url: "/post/" + pid
        };

        const target = options.collection
            ? { collection: options.collection }
            : undefined;

        const updated = await runStage(
            pid,
            "metadata_qdrant",
            () => Qdrant.overwritePayload(
                [pointId],
                payload,
                target
            ),
            options.onStage
        );

        if (updated === false) {
            return skipped("collection_missing");
        }

        return {
            updated: true,
            skipped: false
        };
    });
}

async function indexPosts(pids = [], rawOptions = {}) {
    if (!Array.isArray(pids)) {
        throw new TypeError("Post IDs must be an array");
    }

    const options = normalizeOptions(rawOptions);

    const unique = [
        ...new Set(
            pids
                .map(Number)
                .filter(pid => Number.isSafeInteger(pid) && pid > 0)
        )
    ];

    const results = [];

    for (const pid of unique) {
        try {
            results.push({
                pid,
                indexed: await indexPost(pid, options)
            });
        } catch (error) {
            const message = error instanceof Error
                ? error.message
                : String(error);

            console.error(
                `[Integration] indexing post ${pid} failed:`,
                message
            );

            results.push({
                pid,
                indexed: false,
                error: message
            });
        }
    }

    return results;
}

module.exports = {
    createId,
    indexPost,
    updatePostMetadata,
    indexPosts,
    removePost,
    setDirtyTracker,
    waitForIdle,
    beginWriteBarrier,
    endWriteBarrier
};
