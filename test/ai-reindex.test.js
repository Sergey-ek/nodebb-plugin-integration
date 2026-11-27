"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire")
    .noCallThru()
    .noPreserveCache();

function loadReindex(overrides = {}) {
    const calls = {
        indexed: [],
        deleted: [],
        scroll: []
    };

    const Posts = {
        getAllPostIds: async () => {
            if (overrides.getAllPostIds) {
                return overrides.getAllPostIds();
            }

            return [1, 2];
        },

        getPostMeta: async pid => {
            if (overrides.getPostMeta) {
                return overrides.getPostMeta(pid);
            }

            return null;
        }
    };

    const Indexer = {
        indexPost: async pid => {
            calls.indexed.push(pid);

            if (overrides.indexPost) {
                return overrides.indexPost(pid);
            }

            return pid === 1;
        }
    };

    const Qdrant = {
        scrollPosts: async (offset, limit) => {
            calls.scroll.push({ offset, limit });

            if (overrides.scrollPosts) {
                return overrides.scrollPosts(offset, limit);
            }

            return {
                points: [
                    { id: "stale-point", payload: { pid: 99 } }
                ],
                next_page_offset: null
            };
        },

        deletePoints: async ids => {
            calls.deleted.push(...ids);

            if (overrides.deletePoints) {
                return overrides.deletePoints(ids);
            }
        }
    };

    const Reindex = proxyquire("../src/ai/reindex", {
        "../nodebb/posts": Posts,
        "./indexer": Indexer,
        "./qdrant": Qdrant
    });

    return { Reindex, calls };
}

async function waitForCompletion(Reindex) {
    for (let i = 0; i < 1000; i += 1) {
        const status = Reindex.getStatus();

        if (status.status !== "running") {
            return status;
        }

        await new Promise(resolve => setImmediate(resolve));
    }

    throw new Error("Reindex did not finish in time");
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

describe("Full reindex manager", () => {
    it("indexes all snapshot posts and removes stale vectors", async () => {
        const { Reindex, calls } = loadReindex({
            getPostMeta: async pid => {
                if (pid === 99) {
                    return null;
                }

                return { pid, deleted: 0 };
            }
        });

        const initial = Reindex.start();

        assert.equal(initial.status, "running");

        const status = await waitForCompletion(Reindex);

        assert.equal(status.status, "completed");
        assert.equal(status.phase, "finished");
        assert.equal(status.total, 2);
        assert.equal(status.processed, 2);
        assert.equal(status.indexed, 1);
        assert.equal(status.skipped, 1);
        assert.equal(status.failed, 0);
        assert.equal(status.cleanupDeleted, 1);

        assert.deepEqual(calls.indexed, [1, 2]);
        assert.deepEqual(calls.deleted, ["stale-point"]);
        assert.equal(calls.scroll.length, 1);
    });

    it("preserves vectors for posts created after the snapshot", async () => {
        const { Reindex, calls } = loadReindex({
            getPostMeta: async pid => {
                if (pid === 99) {
                    return { pid, deleted: 0 };
                }

                return null;
            }
        });

        Reindex.start();

        const status = await waitForCompletion(Reindex);

        assert.equal(status.status, "completed");
        assert.equal(status.cleanupDeleted, 0);
        assert.deepEqual(calls.deleted, []);
    });

    it("skips stale-vector cleanup when indexing has errors", async () => {
        const { Reindex, calls } = loadReindex({
            indexPost: async pid => {
                if (pid === 1) {
                    throw new Error("Embedding API unavailable");
                }

                return true;
            }
        });

        await withoutConsoleErrors(async () => {
            Reindex.start();

            const status = await waitForCompletion(Reindex);

            assert.equal(status.status, "completed_with_errors");
            assert.equal(status.phase, "finished");
            assert.equal(status.total, 2);
            assert.equal(status.processed, 2);
            assert.equal(status.indexed, 1);
            assert.equal(status.failed, 1);
            assert.equal(status.lastError, "Embedding API unavailable");
        });

        assert.deepEqual(calls.indexed, [1, 2]);
        assert.equal(calls.scroll.length, 0);
        assert.deepEqual(calls.deleted, []);
    });

    it("rejects a second start while a reindex is running", async () => {
        let resolveSnapshot;

        const snapshotPromise = new Promise(resolve => {
            resolveSnapshot = resolve;
        });

        const { Reindex } = loadReindex({
            getAllPostIds: () => snapshotPromise
        });

        const initial = Reindex.start();

        assert.equal(initial.status, "running");

        assert.throws(
            () => Reindex.start(),
            /already running/
        );

        resolveSnapshot([]);

        const status = await waitForCompletion(Reindex);

        assert.equal(status.status, "completed");
        assert.equal(status.total, 0);
        assert.equal(status.processed, 0);
    });

    it("reports a failed run when the initial post snapshot fails", async () => {
        const { Reindex, calls } = loadReindex({
            getAllPostIds: async () => {
                throw new Error("NodeBB database unavailable");
            }
        });

        await withoutConsoleErrors(async () => {
            Reindex.start();

            const status = await waitForCompletion(Reindex);

            assert.equal(status.status, "failed");
            assert.equal(status.phase, "finished");
            assert.equal(status.lastError, "NodeBB database unavailable");
        });

        assert.deepEqual(calls.indexed, []);
        assert.equal(calls.scroll.length, 0);
    });
});
