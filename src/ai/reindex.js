"use strict";

const Posts = require("../nodebb/posts");
const Indexer = require("./indexer");
const Qdrant = require("./qdrant");
const OperationLock = require("./operation-lock");

const PAGE_SIZE = 256;

let running = false;
let releaseOperation = null;

let state = {
    status: "idle",
    phase: "idle",
    total: 0,
    processed: 0,
    indexed: 0,
    skipped: 0,
    failed: 0,
    cleanupDeleted: 0,
    errors: [],
    startedAt: null,
    finishedAt: null,
    lastError: null
};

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

    if (state.errors.length < 10) {
        state.errors.push(message);
    }
}

function isDeleted(value) {
    return value === true || Number(value) === 1;
}

async function cleanupStalePoints(snapshot) {
    let offset;
    const staleIds = [];

    do {
        const page = await Qdrant.scrollPosts(offset, PAGE_SIZE);

        for (const point of page.points) {
            const pid = Number(point?.payload?.pid);

            if (!Number.isSafeInteger(pid) || pid <= 0) {
                continue;
            }

            if (snapshot.has(pid)) {
                continue;
            }

            // Preserve posts created after the reindex snapshot.
            const meta = await Posts.getPostMeta(pid);

            if (!meta || isDeleted(meta.deleted)) {
                staleIds.push(point.id);
            }
        }

        offset = page.next_page_offset;
    } while (offset !== null && offset !== undefined);

    for (let i = 0; i < staleIds.length; i += PAGE_SIZE) {
        const batch = staleIds.slice(i, i + PAGE_SIZE);
        await Qdrant.deletePoints(batch);
        state.cleanupDeleted += batch.length;
    }
}

async function run() {
    try {
        state.phase = "snapshot";
        const pids = await Posts.getAllPostIds();
        const snapshot = new Set(pids);

        state.total = pids.length;
        state.phase = "indexing";

        for (const pid of pids) {
            try {
                const indexed = await Indexer.indexPost(pid);

                if (indexed) {
                    state.indexed += 1;
                } else {
                    state.skipped += 1;
                }
            } catch (error) {
                state.failed += 1;
                setError(error);

                console.error(
                    `[NodeBB Integration] full reindex failed for post ${pid}:`,
                    error instanceof Error ? error.message : String(error)
                );
            }

            state.processed += 1;
        }

        if (state.failed > 0) {
            state.status = "completed_with_errors";
            state.phase = "finished";
            return;
        }

        state.phase = "cleanup";
        await cleanupStalePoints(snapshot);

        state.status = "completed";
        state.phase = "finished";
    } catch (error) {
        setError(error);
        state.status = "failed";
        state.phase = "finished";

        console.error(
            "[NodeBB Integration] full reindex failed:",
            error instanceof Error ? error.message : String(error)
        );
    } finally {
        state.finishedAt = new Date().toISOString();
        running = false;
        releaseOperation?.();
        releaseOperation = null;
    }
}

function start() {
    if (running) {
        throw new Error("A full reindex is already running");
    }

    const Migration = require("./migration");

    if (Migration.isRunning()) {
        throw new Error("An embedding migration is already running");
    }

    releaseOperation = OperationLock.acquire("reindex");
    running = true;

    state = {
        status: "running",
        phase: "starting",
        total: 0,
        processed: 0,
        indexed: 0,
        skipped: 0,
        failed: 0,
        cleanupDeleted: 0,
        errors: [],
        startedAt: new Date().toISOString(),
        finishedAt: null,
        lastError: null
    };

    // run() handles its own errors and updates the task state.
    run().catch((error) => {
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

function isRunning() {
    return running;
}

module.exports = {
    start,
    getStatus,
    isRunning
};
