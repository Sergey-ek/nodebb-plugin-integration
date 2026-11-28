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

async function indexPostUnlocked(pid, options = {}) {
    const meta = await Posts.getPostMeta(pid);

    if (!meta) {
        await deletePostPoint(pid, options);
        return false;
    }

    if (meta.deleted === true || Number(meta.deleted) === 1) {
        await deletePostPoint(pid, options);
        return false;
    }

    const tid = Number(meta.tid);
    const uid = Number(meta.uid);

    if (
        !Number.isSafeInteger(tid) || tid <= 0 ||
        !Number.isSafeInteger(uid) || uid < 0
    ) {
        throw new Error("Invalid post metadata for post " + pid);
    }

    const topic = await Topics.getTopic(tid);

    if (!topic || topic.deleted === true || Number(topic.deleted) === 1) {
        await deletePostPoint(pid, options);
        return false;
    }

    const settings = await Config.get();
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
        await deletePostPoint(pid, options);
        return false;
    }

    const content = await Posts.getPostContent(pid);
    const post = { ...meta, ...content };
    const text = Embeddings.preparePost(post);

    if (!text) {
        await deletePostPoint(pid, options);
        return false;
    }

    const vector = await Embeddings.create(
        text,
        options.dimensions !== undefined
            ? { dimensions }
            : {}
    );

    if (
        !Array.isArray(vector) ||
        vector.length !== dimensions ||
        !vector.every(Number.isFinite)
    ) {
        throw new Error("Invalid embedding returned for post " + pid);
    }

    const target = {};

    if (options.collection !== undefined) {
        target.collection = options.collection;
    }

    if (options.dimensions !== undefined) {
        target.dimensions = dimensions;
    }

    await Qdrant.ensureCollection(
        Object.keys(target).length ? target : undefined
    );

    await Qdrant.upsert(
        [
            {
                id: createId(pid),
                vector,
                payload: {
                    type: "post",
                    pid,
                    tid,
                    uid,
                    cid
                }
            }
        ],
        Object.keys(target).length ? target : undefined
    );

    return true;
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
    indexPosts,
    removePost,
    setDirtyTracker,
    waitForIdle,
    beginWriteBarrier,
    endWriteBarrier
};
