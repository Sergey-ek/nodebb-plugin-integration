"use strict";

const crypto = require("crypto");

const Config = require("../config");
const Posts = require("../nodebb/posts");
const Topics = require("../nodebb/topics");
const Embeddings = require("./embeddings");
const Qdrant = require("./qdrant");

const postOperations = new Map();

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

async function deletePostPoint(pid) {
    await Qdrant.deletePoints([createId(pid)]);
    return true;
}

async function removePost(pid) {
    pid = Number(pid);

    if (!Number.isSafeInteger(pid) || pid <= 0) {
        return false;
    }

    return enqueuePostOperation(pid, () => deletePostPoint(pid));
}

async function indexPost(postOrPid) {
    const pid = Number(
        typeof postOrPid === "object"
            ? postOrPid?.pid
            : postOrPid
    );

    if (!Number.isSafeInteger(pid) || pid <= 0) {
        throw new TypeError("Invalid post ID");
    }

    return enqueuePostOperation(pid, () => indexPostUnlocked(pid));
}

async function indexPostUnlocked(pid) {

    const meta = await Posts.getPostMeta(pid);

    if (!meta) {
        await deletePostPoint(pid);
        return false;
    }

    if (meta.deleted === true || Number(meta.deleted) === 1) {
        await deletePostPoint(pid);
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
        await deletePostPoint(pid);
        return false;
    }

    const settings = await Config.get();
    const cid = Number(topic.cid);

    if (
        !Number.isSafeInteger(cid) ||
        cid <= 0 ||
        (
            Array.isArray(settings.excludedCategories) &&
            settings.excludedCategories.includes(cid)
        )
    ) {
        await deletePostPoint(pid);
        return false;
    }

    const content = await Posts.getPostContent(pid);
    const post = { ...meta, ...content };
    const text = Embeddings.preparePost(post);

    if (!text) {
        await deletePostPoint(pid);
        return false;
    }

    const vector = await Embeddings.create(text);

    if (
        !Array.isArray(vector) ||
        vector.length !== settings.embeddingDimensions ||
        !vector.every(Number.isFinite)
    ) {
        throw new Error("Invalid embedding returned for post " + pid);
    }

    await Qdrant.ensureCollection();

    await Qdrant.upsert([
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
    ]);

    return true;
}

async function indexPosts(pids = []) {
    if (!Array.isArray(pids)) {
        throw new TypeError("Post IDs must be an array");
    }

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
                indexed: await indexPost(pid)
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
    removePost
};
