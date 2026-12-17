"use strict";

const Config = require("../config");
const Qdrant = require("./qdrant");
const Indexer = require("./indexer");
const OperationLock = require("./operation-lock");

const PAGE_SIZE = 128;
const MAX_ERRORS = 50;

let releaseOperation = null;
let runner = null;

let state = createInitialState();

function createInitialState() {
    return {
        status: "idle",
        total: 0,
        processed: 0,
        updated: 0,
        skipped: 0,
        failed: 0,
        errors: [],
        currentPid: null,
        currentStage: null,
        startedAt: null,
        finishedAt: null,
        collection: null,
        lastError: null
    };
}

function getStatus() {
    return {
        ...state,
        errors: state.errors.map(error => ({ ...error }))
    };
}

function addError(error) {
    if (state.errors.length >= MAX_ERRORS) {
        return;
    }

    state.errors.push({
        pid: error.pid ?? null,
        stage: error.stage ?? null,
        message: error.message || String(error)
    });
}

async function run() {
    const settings = await Config.get();
    const collection = settings.collection;

    if (
        typeof collection !== "string" ||
        !collection.trim()
    ) {
        throw new Error("Active Qdrant collection is not configured");
    }

    state.collection = collection.trim();
    state.total = await Qdrant.countPosts(state.collection);

    if (state.total === null) {
        throw new Error(`Qdrant collection does not exist: ${state.collection}`);
    }

    let offset = null;
    let previousOffset = null;

    while (true) {
        const page = await Qdrant.scrollPosts(
            offset,
            PAGE_SIZE,
            { collection: state.collection }
        );

        const points = Array.isArray(page.points) ? page.points : [];

        for (const point of points) {
            const payload = point && point.payload ? point.payload : {};
            const pid = Number(payload.pid);

            state.currentPid = Number.isSafeInteger(pid) && pid > 0
                ? pid
                : null;
            state.currentStage = "metadata_refresh";

            state.processed++;

            if (
                !Number.isSafeInteger(pid) || pid <= 0 ||
                point.id === undefined || point.id === null
            ) {
                state.skipped++;
                addError({
                    pid: state.currentPid,
                    stage: "point_validation",
                    message: "Point has no valid post ID or Qdrant ID"
                });
                continue;
            }

            try {
                const result = await Indexer.updatePostMetadata(
                    pid,
                    point.id,
                    {
                        collection: state.collection,
                        onStage: stage => {
                            state.currentStage = stage;
                        }
                    }
                );

                if (result.updated) {
                    state.updated++;
                } else {
                    state.skipped++;
                }
            } catch (error) {
                state.failed++;
                addError({
                    pid,
                    stage: error.stage || state.currentStage,
                    message: error instanceof Error
                        ? error.message
                        : String(error)
                });
            }
        }

        const nextOffset = page.next_page_offset ?? null;

        if (nextOffset === null) {
            break;
        }

        if (JSON.stringify(nextOffset) === JSON.stringify(offset) ||
            JSON.stringify(nextOffset) === JSON.stringify(previousOffset)) {
            throw new Error("Qdrant pagination cursor did not advance");
        }

        previousOffset = offset;
        offset = nextOffset;
    }

    state.status = state.failed > 0
        ? "completed_with_errors"
        : "completed";
}

function start() {
    if (state.status === "running") {
        throw new Error("Metadata refresh is already running");
    }

    const release = OperationLock.acquire("metadata-refresh");

    state = createInitialState();
    state.status = "running";
    state.startedAt = Date.now();

    releaseOperation = release;

    runner = Promise.resolve()
        .then(run)
        .catch(error => {
            state.status = "failed";
            state.lastError = error instanceof Error
                ? error.message
                : String(error);
            addError({
                stage: state.currentStage,
                message: state.lastError
            });
        })
        .finally(() => {
            if (state.status === "running") {
                state.status = "completed";
            }

            state.currentPid = null;
            state.currentStage = null;
            state.finishedAt = Date.now();

            if (releaseOperation) {
                releaseOperation();
                releaseOperation = null;
            }

            runner = null;
        });

    return getStatus();
}

module.exports = {
    start,
    getStatus
};
