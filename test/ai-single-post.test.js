"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire")
    .noCallThru()
    .noPreserveCache();

function loadSinglePost(overrides = {}) {
    const calls = {
        indexed: [],
        acquired: [],
        released: 0
    };

    let owner = null;

    const OperationLock = {
        acquire(name) {
            if (owner !== null) {
                throw new Error(
                    `Cannot start ${name}: ${owner} operation is already running`
                );
            }

            owner = name;
            calls.acquired.push(name);

            let released = false;

            return () => {
                if (released) {
                    return false;
                }

                released = true;
                owner = null;
                calls.released += 1;
                return true;
            };
        },

        getOwner() {
            return owner;
        }
    };

    const Indexer = {
        indexPost: async (pid, options) => {
            calls.indexed.push({ pid, options });

            if (overrides.indexPost) {
                return overrides.indexPost(pid, options);
            }

            options.onStage?.("embeddings");
            return true;
        }
    };

    const Validation = {
        validateEmbeddingTimeout(value) {
            const timeout = Number(value);

            if (
                !Number.isSafeInteger(timeout) ||
                timeout < 1000 ||
                timeout > 3600000
            ) {
                throw new Error("Invalid embedding timeout");
            }

            return timeout;
        }
    };

    const SinglePost = proxyquire("../src/ai/single-post", {
        "./operation-lock": OperationLock,
        "./indexer": Indexer,
        "../config/validation": Validation
    });

    return {
        SinglePost,
        calls,
        getOwner: () => owner
    };
}

async function waitForCompletion(SinglePost) {
    for (let i = 0; i < 1000; i += 1) {
        const status = SinglePost.getStatus();

        if (status.status !== "running") {
            return status;
        }

        await new Promise(resolve => setImmediate(resolve));
    }

    throw new Error("Single-post indexing did not finish in time");
}

async function withoutConsoleErrors(callback) {
    const original = console.error;
    console.error = () => {};

    try {
        return await callback();
    } finally {
        console.error = original;
    }
}

describe("Single-post indexing manager", () => {
    it("indexes a post and passes PID and timeout to the indexer", async () => {
        const { SinglePost, calls, getOwner } = loadSinglePost();

        const initial = SinglePost.start({
            pid: 123,
            timeout: 600000
        });

        assert.equal(initial.status, "running");
        assert.equal(initial.pid, 123);
        assert.equal(getOwner(), "single-post-indexing");

        const status = await waitForCompletion(SinglePost);

        assert.equal(status.status, "completed");
        assert.equal(status.indexed, true);
        assert.equal(status.pid, 123);
        assert.equal(status.stage, null);
        assert.equal(typeof status.durationMs, "number");
        assert.ok(status.startedAt);
        assert.ok(status.finishedAt);

        assert.equal(calls.indexed.length, 1);
        assert.equal(calls.indexed[0].pid, 123);
        assert.equal(calls.indexed[0].options.timeout, 600000);
        assert.equal(getOwner(), null);
        assert.equal(calls.released, 1);
    });

    it("reports a skipped post when the indexer returns false", async () => {
        const { SinglePost, calls, getOwner } = loadSinglePost({
            indexPost: async () => false
        });

        SinglePost.start({ pid: 456, timeout: 60000 });

        const status = await waitForCompletion(SinglePost);

        assert.equal(status.status, "skipped");
        assert.equal(status.indexed, false);
        assert.match(status.message, /456/);
        assert.equal(getOwner(), null);
        assert.equal(calls.released, 1);
    });

    it("records indexing errors and releases the operation lock", async () => {
        const { SinglePost, calls, getOwner } = loadSinglePost({
            indexPost: async () => {
                const cause = new Error("Connection timed out");
                const error = new Error("Embedding request failed");
                error.stage = "embeddings";
                error.originalMessage = "Provider request failed";
                error.cause = cause;
                throw error;
            }
        });

        await withoutConsoleErrors(async () => {
            SinglePost.start({ pid: 789, timeout: 60000 });

            const status = await waitForCompletion(SinglePost);

            assert.equal(status.status, "failed");
            assert.equal(status.error, "Embedding request failed");
            assert.equal(status.errorDetails.pid, 789);
            assert.equal(status.errorDetails.stage, "embeddings");
            assert.equal(
                status.errorDetails.originalMessage,
                "Provider request failed"
            );
            assert.equal(
                status.errorDetails.causeMessage,
                "Connection timed out"
            );
        });

        assert.equal(getOwner(), null);
        assert.equal(calls.released, 1);
    });

    it("rejects a second operation while the first is running", async () => {
        let resolveIndexing;

        const { SinglePost, calls, getOwner } = loadSinglePost({
            indexPost: () => new Promise(resolve => {
                resolveIndexing = resolve;
            })
        });

        SinglePost.start({ pid: 100, timeout: 60000 });

        assert.equal(SinglePost.isRunning(), true);
        assert.throws(
            () => SinglePost.start({ pid: 101, timeout: 60000 }),
            /already running/
        );

        assert.equal(calls.indexed.length, 1);
        assert.equal(getOwner(), "single-post-indexing");

        resolveIndexing(true);

        const status = await waitForCompletion(SinglePost);

        assert.equal(status.status, "completed");
        assert.equal(calls.released, 1);
        assert.equal(getOwner(), null);
    });

    it("rejects invalid PID and timeout before acquiring the lock", () => {
        const { SinglePost, calls, getOwner } = loadSinglePost();

        assert.throws(
            () => SinglePost.start({ pid: 0, timeout: 60000 }),
            /PID must be a positive integer/
        );

        assert.throws(
            () => SinglePost.start({ pid: 123, timeout: 500 }),
            /Invalid embedding timeout/
        );

        assert.equal(calls.acquired.length, 0);
        assert.equal(getOwner(), null);
        assert.equal(SinglePost.isRunning(), false);
    });

    it("allows another operation after the previous one completes", async () => {
        const { SinglePost, calls, getOwner } = loadSinglePost();

        SinglePost.start({ pid: 200, timeout: 60000 });
        await waitForCompletion(SinglePost);

        const next = SinglePost.start({ pid: 201, timeout: 60000 });

        assert.equal(next.status, "running");
        assert.equal(next.pid, 201);

        const status = await waitForCompletion(SinglePost);

        assert.equal(status.status, "completed");
        assert.deepEqual(
            calls.indexed.map(item => item.pid),
            [200, 201]
        );
        assert.equal(calls.released, 2);
        assert.equal(getOwner(), null);
    });
});
