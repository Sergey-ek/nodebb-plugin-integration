"use strict";

const OperationLock = require("./operation-lock");
const Indexer = require("./indexer");
const Validation = require("../config/validation");

let running = false;
let releaseOperation = null;
let state = createInitialState();

function createInitialState() {
    return {
        status: "idle",
        pid: null,
        stage: null,
        indexed: null,
        message: null,
        error: null,
        errorDetails: null,
        startedAt: null,
        finishedAt: null,
        durationMs: null
    };
}

function getStatus() {
    return {
        ...state,
        errorDetails: state.errorDetails ? { ...state.errorDetails } : null
    };
}

function normalizePid(value) {
    const pid = Number(value);
    if (!Number.isSafeInteger(pid) || pid <= 0) {
        throw new TypeError("PID must be a positive integer");
    }
    return pid;
}

async function run(pid, timeout) {
    const started = Date.now();

    try {
        const indexed = await Indexer.indexPost(pid, {
            timeout,
            onStage(stage) {
                state.stage = stage;
            }
        });

        state.indexed = indexed;
        state.status = indexed ? "completed" : "skipped";
        state.message = indexed
            ? `Post ${pid} was indexed and upserted in Qdrant`
            : `Post ${pid} was skipped (deleted, missing, excluded, or empty)`;
    } catch (error) {
        const cause = error && error.cause;
        state.status = "failed";
        state.error = error instanceof Error ? error.message : String(error);
        state.errorDetails = {
            pid,
            stage: error && error.stage ? error.stage : state.stage,
            originalMessage: error && error.originalMessage
                ? error.originalMessage
                : (cause && cause.message) || state.error,
            causeMessage: cause && cause.message ? cause.message : null
        };
        console.error(`[NodeBB Integration] manual indexing PID ${pid} failed:`, error);
    } finally {
        state.durationMs = Date.now() - started;
        state.finishedAt = new Date().toISOString();
        state.stage = null;
        running = false;
        releaseOperation?.();
        releaseOperation = null;
    }
}

function start(data = {}) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new TypeError("Single-post indexing data must be an object");
    }
    if (running) {
        throw new Error("Single-post indexing is already running");
    }

    const pid = normalizePid(data.pid);
    const timeout = Validation.validateEmbeddingTimeout(data.timeout);

    releaseOperation = OperationLock.acquire("single-post-indexing");
    running = true;
    state = createInitialState();
    state.status = "running";
    state.pid = pid;
    state.stage = "starting";
    state.startedAt = new Date().toISOString();

    run(pid, timeout).catch((error) => {
        state.status = "failed";
        state.error = error instanceof Error ? error.message : String(error);
        state.finishedAt = new Date().toISOString();
        running = false;
        releaseOperation?.();
        releaseOperation = null;
    });

    return getStatus();
}

module.exports = { start, getStatus, isRunning: () => running };
