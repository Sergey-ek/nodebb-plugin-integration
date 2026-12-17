"use strict";

const Config = require("../config");
const Embeddings = require("./embeddings");
const Qdrant = require("./qdrant");
const Posts = require("../nodebb/posts");
const Topics = require("../nodebb/topics");
const Privileges = require("../nodebb/privileges");

const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 20;
const OVERFETCH_FACTOR = 5;
const MAX_CANDIDATES = 100;

function validateUid(uid) {
    uid = Number(uid);

    if (!Number.isSafeInteger(uid) || uid < 0) {
        throw new TypeError("Invalid user ID");
    }

    return uid;
}

function normalizeLimit(limit) {
    limit = Number(limit);

    if (!Number.isSafeInteger(limit)) {
        return DEFAULT_LIMIT;
    }

    return Math.max(1, Math.min(limit, MAX_LIMIT));
}

function isDeleted(value) {
    return value === true || Number(value) === 1;
}

async function search(query, uid, limit = DEFAULT_LIMIT) {
    const settings = await Config.get();

    if (typeof query !== "string" || !query.trim()) {
        return [];
    }

    uid = validateUid(uid);
    limit = normalizeLimit(limit);

    const excludedCategories = new Set(
        (Array.isArray(settings.excludedCategories)
            ? settings.excludedCategories
            : []
        ).map(Number).filter(
            cid => Number.isSafeInteger(cid) && cid > 0
        )
    );

    const vector = await Embeddings.create(query.trim());

    if (
        !Array.isArray(vector) ||
        vector.length !== settings.embeddingDimensions ||
        !vector.every(Number.isFinite)
    ) {
        throw new Error("Invalid query embedding");
    }

    const candidates = await Qdrant.search(
        vector,
        Math.min(limit * OVERFETCH_FACTOR, MAX_CANDIDATES)
    );

    if (!Array.isArray(candidates) || !candidates.length) {
        return [];
    }

    const allowed = [];

    for (const candidate of candidates) {
        const payload = candidate?.payload || {};
        const pid = Number(payload.pid);
        const tid = Number(payload.tid);
        const cid = Number(payload.cid);

        if (
            payload.type !== "post" ||
            !Number.isSafeInteger(pid) || pid <= 0 ||
            !Number.isSafeInteger(tid) || tid <= 0 ||
            !Number.isSafeInteger(cid) || cid <= 0
        ) {
            continue;
        }

        if (excludedCategories.has(cid)) {
            continue;
        }

        const [postAllowed, topicAllowed] = await Promise.all([
            Privileges.canReadPost(pid, uid),
            Privileges.canReadTopic(tid, uid)
        ]);

        if (postAllowed && topicAllowed) {
            allowed.push({
                pid,
                tid,
                cid,
                timestamp: Number.isFinite(Number(payload.timestamp))
                    ? Number(payload.timestamp)
                    : null,
                title: typeof payload.title === "string"
                    ? payload.title
                    : "",
                url: typeof payload.url === "string" && payload.url
                    ? payload.url
                    : "/post/" + pid,
                score: Number.isFinite(Number(candidate.score))
                    ? Number(candidate.score)
                    : 0
            });
        }
    }

    if (!allowed.length) {
        return [];
    }

    const [posts, topics] = await Promise.all([
        Posts.getPosts(
            allowed.map(item => item.pid),
            uid
        ),
        Topics.getTopics(
            [...new Set(allowed.map(item => item.tid))]
        )
    ]);

    if (!Array.isArray(posts) || !Array.isArray(topics)) {
        return [];
    }

    const postsById = new Map(
        posts.filter(Boolean).map(post => [
            Number(post.pid),
            post
        ])
    );

    const topicsById = new Map(
        topics.filter(Boolean).map(topic => [
            Number(topic.tid),
            topic
        ])
    );

    return allowed
        .map(item => {
            const post = postsById.get(item.pid);
            const topic = topicsById.get(item.tid);

            if (
                !post ||
                !topic ||
                isDeleted(post.deleted) ||
                isDeleted(topic.deleted) ||
                Number(post.pid) !== item.pid ||
                Number(post.tid) !== item.tid ||
                Number(topic.tid) !== item.tid ||
                !Number.isSafeInteger(Number(post.uid)) ||
                Number(post.uid) <= 0
            ) {
                return null;
            }

            const currentCid = Number(topic.cid);

            if (
                !Number.isSafeInteger(currentCid) ||
                currentCid <= 0 ||
                currentCid !== item.cid ||
                excludedCategories.has(currentCid)
            ) {
                return null;
            }

            return {
                pid: item.pid,
                tid: item.tid,
                uid: Number(post.uid),
                cid: currentCid,
                timestamp: Number.isFinite(Number(post.timestamp))
                    ? Number(post.timestamp)
                    : item.timestamp,
                title: typeof topic.title === "string" && topic.title
                    ? topic.title
                    : item.title,
                url: item.url,
                score: item.score,
                content: post.content
            };
        })
        .filter(Boolean)
        .slice(0, limit);
}

async function searchText(query, uid, limit = DEFAULT_LIMIT) {
    return search(query, uid, limit);
}

module.exports = {
    search,
    searchText
};
