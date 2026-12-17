"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire")
    .noCallThru()
    .noPreserveCache();

function loadMigration(overrides = {}) {
    const settings = {
        collection: "nodebb_knowledge",
        embeddingDimensions: 3
    };

    const calls = {
        created: [],
        deleted: [],
        indexed: [],
        commits: [],
        trackerChanges: [],
        barriersStarted: 0,
        barriersEnded: 0,
        idleWaits: 0
    };

    let dirtyTracker = null;

    const Config = {
        get: async () => ({ ...settings }),

        commitEmbeddingMigration: async values => {
            calls.commits.push({ ...values });

            if (overrides.beforeCommit) {
                await overrides.beforeCommit({
                    values,
                    settings,
                    getDirtyTracker: () => dirtyTracker
                });
            }

            settings.collection = values.collection;
            settings.embeddingDimensions = values.dimensions;

            return { ...settings };
        }
    };

    const Indexer = {
        setDirtyTracker(callback) {
            dirtyTracker = callback;
            calls.trackerChanges.push(Boolean(callback));
        },

        waitForIdle: async () => {
            calls.idleWaits += 1;
        },

        beginWriteBarrier() {
            calls.barriersStarted += 1;
        },

        endWriteBarrier() {
            calls.barriersEnded += 1;
        },

        indexPost: async (pid, options) => {
            calls.indexed.push({ pid, ...options });

            if (overrides.indexPost) {
                return overrides.indexPost(pid, options);
            }

            if (overrides.dirtyDuringIndex) {
                overrides.dirtyDuringIndex({
                    pid,
                    options,
                    markDirty: value => dirtyTracker?.(value)
                });
            }

            return true;
        }
    };

    const Qdrant = {
        countPosts: async collection => {
            if (overrides.countPosts) {
                return overrides.countPosts(collection);
            }

            return 2;
        },

        getCollectionInfo: async collection => {
            if (overrides.getCollectionInfo) {
                return overrides.getCollectionInfo(collection);
            }

            return {
                config: {
                    params: {
                        vectors: {
                            size: 3,
                            distance: "Cosine"
                        }
                    }
                }
            };
        },

        createCollection: async (collection, dimensions) => {
            calls.created.push({ collection, dimensions });

            if (overrides.createCollection) {
                return overrides.createCollection(collection, dimensions);
            }

            return true;
        },

        deleteCollection: async collection => {
            calls.deleted.push(collection);

            if (overrides.deleteCollection) {
                return overrides.deleteCollection(collection);
            }

            return true;
        }
    };

    const Posts = {
        getAllPostIds: async () => {
            if (overrides.getAllPostIds) {
                return overrides.getAllPostIds();
            }

            return [1, 2];
        }
    };

    const Reindex = {
        isRunning: () => Boolean(overrides.reindexRunning)
    };

    const Migration = proxyquire("../src/ai/migration", {
        "../config": Config,
        "../nodebb/posts": Posts,
        "./indexer": Indexer,
        "./qdrant": Qdrant,
        "./reindex": Reindex
    });

    return {
        Migration,
        calls,
        settings,
        getDirtyTracker: () => dirtyTracker
    };
}

async function waitForCompletion(Migration) {
    for (let i = 0; i < 1000; i += 1) {
        const status = Migration.getStatus();

        if (status.status !== "running") {
            return status;
        }

        await new Promise(resolve => setImmediate(resolve));
    }

    throw new Error("Migration did not finish in time");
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

describe("Embedding dimension migration", () => {
    it("includes the indexed post count in migration info", async () => {
        const { Migration } = loadMigration();
        const result = await Migration.getInfo();

        assert.equal(result.qdrantAvailable, true);
        assert.equal(result.collectionExists, true);
        assert.equal(result.indexedPosts, 2);
    });

    it("keeps indexed post count null when the collection is missing", async () => {
        const { Migration } = loadMigration({
            getCollectionInfo: async () => null
        });
        const result = await Migration.getInfo();

        assert.equal(result.qdrantAvailable, true);
        assert.equal(result.collectionExists, false);
        assert.equal(result.indexedPosts, null);
    });

    it("keeps indexed post count null when Qdrant count fails", async () => {
        const { Migration } = loadMigration({
            countPosts: async () => {
                throw new Error("count failed");
            }
        });
        const result = await Migration.getInfo();

        assert.equal(result.qdrantAvailable, true);
        assert.equal(result.collectionExists, true);
        assert.equal(result.indexedPosts, null);
        assert.equal(result.warning, "count failed");
    });

    it("creates a new collection, indexes the snapshot, switches settings and deletes the old collection", async () => {
        const { Migration, calls, settings } = loadMigration();

        const initial = Migration.start({ dimensions: 5 });

        assert.equal(initial.status, "running");

        const status = await waitForCompletion(Migration);

        assert.equal(status.status, "completed");
        assert.equal(status.phase, "finished");
        assert.equal(status.total, 2);
        assert.equal(status.processed, 2);
        assert.equal(status.failed, 0);
        assert.equal(status.oldCollection, "nodebb_knowledge");
        assert.equal(status.oldDimensions, 3);
        assert.equal(status.newDimensions, 5);

        assert.equal(calls.created.length, 1);
        assert.equal(calls.created[0].dimensions, 5);
        assert.ok(calls.created[0].collection.startsWith(
            "nodebb_knowledge_migrating_"
        ));

        assert.deepEqual(
            calls.indexed.map(item => item.pid),
            [1, 2]
        );

        assert.equal(settings.collection, calls.created[0].collection);
        assert.equal(settings.embeddingDimensions, 5);
        assert.deepEqual(calls.deleted, ["nodebb_knowledge"]);
        assert.equal(calls.barriersStarted, 1);
        assert.equal(calls.barriersEnded, 1);
        assert.equal(Migration.isRunning(), false);
    });

    it("uses the actual existing Qdrant vector size as the old dimension", async () => {
        const { Migration } = loadMigration({
            getCollectionInfo: async () => ({
                config: {
                    params: {
                        vectors: {
                            size: 7,
                            distance: "Cosine"
                        }
                    }
                }
            })
        });

        Migration.start({ dimensions: 9 });

        const status = await waitForCompletion(Migration);

        assert.equal(status.status, "completed");
        assert.equal(status.oldDimensions, 7);
        assert.equal(status.newDimensions, 9);
    });

    it("replays posts changed during snapshot indexing", async () => {
        let marked = false;

        const { Migration, calls } = loadMigration({
            dirtyDuringIndex: ({ pid, options, markDirty }) => {
                if (!marked && pid === 1 && options.track === false) {
                    marked = true;
                    markDirty(99);
                }
            }
        });

        Migration.start({ dimensions: 5 });

        const status = await waitForCompletion(Migration);

        assert.equal(status.status, "completed");
        assert.equal(status.replayed, 1);
        assert.ok(calls.indexed.some(item => item.pid === 99));
    });

    it("replays events arriving while migration settings are committed", async () => {
        const { Migration, calls } = loadMigration({
            beforeCommit: async ({ getDirtyTracker }) => {
                getDirtyTracker()?.(77);
            }
        });

        Migration.start({ dimensions: 5 });

        const status = await waitForCompletion(Migration);

        assert.equal(status.status, "completed");
        assert.equal(status.replayed, 1);
        assert.ok(calls.indexed.some(item => item.pid === 77));
        assert.equal(calls.barriersStarted, 1);
        assert.equal(calls.barriersEnded, 1);
    });

    it("does not delete the old collection if snapshot indexing fails", async () => {
        const { Migration, calls, settings } = loadMigration({
            indexPost: async pid => {
                if (pid === 2) {
                    throw new Error("Embedding service unavailable");
                }

                return true;
            }
        });

        await withoutConsoleErrors(async () => {
            Migration.start({ dimensions: 5 });

            const status = await waitForCompletion(Migration);

            assert.equal(status.status, "failed");
            assert.match(status.lastError, /Embedding service unavailable/);
            assert.equal(settings.collection, "nodebb_knowledge");
            assert.equal(settings.embeddingDimensions, 3);
            assert.deepEqual(calls.deleted, [
                calls.created[0].collection
            ]);
            assert.equal(calls.barriersStarted, 0);
            assert.equal(calls.barriersEnded, 0);
        });
    });

    it("reports the failed post and stage without duplicating the error", async () => {
        const { Migration } = loadMigration({
            indexPost: async (pid, options) => {
                if (pid === 2) {
                    options.onStage?.("embeddings");
                    options.onStage?.("embeddings", 17);
                    throw new Error("Request timed out");
                }

                return true;
            }
        });

        await withoutConsoleErrors(async () => {
            Migration.start({ dimensions: 5 });

            const status = await waitForCompletion(Migration);

            assert.equal(status.status, "failed");
            assert.equal(status.failed, 1);
            assert.equal(status.errors.length, 1);
            assert.deepEqual(status.stageTimings.embeddings, {
                count: 1,
                totalMs: 17,
                maxMs: 17,
                lastMs: 17
            });
            assert.deepEqual(status.lastFailure, {
                pid: 2,
                stage: "embeddings",
                durationMs: null,
                message: "Request timed out"
            });
            assert.equal(status.currentPid, null);
            assert.equal(status.currentStage, null);
        });
    });

    it("rejects a migration when the requested dimension is already active", async () => {
        const { Migration, calls } = loadMigration();

        Migration.start({ dimensions: 3 });

        const status = await waitForCompletion(Migration);

        assert.equal(status.status, "failed");
        assert.match(status.lastError, /already match/);
        assert.equal(calls.created.length, 0);
        assert.equal(calls.deleted.length, 0);
    });

    it("rejects migration while a full reindex is running", () => {
        const { Migration } = loadMigration({
            reindexRunning: true
        });

        assert.throws(
            () => Migration.start({ dimensions: 5 }),
            /A full reindex is already running/
        );
    });

    it("rejects unsupported existing vector configuration", async () => {
        const { Migration, calls } = loadMigration({
            getCollectionInfo: async () => ({
                config: {
                    params: {
                        vectors: {
                            size: 3,
                            distance: "Dot"
                        }
                    }
                }
            })
        });

        Migration.start({ dimensions: 5 });

        const status = await waitForCompletion(Migration);

        assert.equal(status.status, "failed");
        assert.match(status.lastError, /Cosine distance/);
        assert.equal(calls.created.length, 0);
    });

    it("reports old collection cleanup failure without rolling back the new collection", async () => {
        const { Migration, settings, calls } = loadMigration({
            deleteCollection: async collection => {
                if (collection === "nodebb_knowledge") {
                    throw new Error("Old collection deletion failed");
                }

                return true;
            }
        });

        Migration.start({ dimensions: 5 });

        const status = await waitForCompletion(Migration);

        assert.equal(status.status, "completed_with_cleanup_warning");
        assert.match(status.cleanupWarning, /Old collection deletion failed/);
        assert.equal(settings.collection, calls.created[0].collection);
        assert.equal(settings.embeddingDimensions, 5);
    });

    it("restores the previous settings if final synchronization fails", async () => {
        let failTargetReplay = false;

        const { Migration, calls, settings } = loadMigration({
            beforeCommit: async ({ getDirtyTracker }) => {
                failTargetReplay = true;
                getDirtyTracker()?.(88);
            },
            indexPost: async (pid, options) => {
                if (failTargetReplay && pid === 88) {
                    throw new Error("Final replay failed");
                }

                return true;
            }
        });

        await withoutConsoleErrors(async () => {
            Migration.start({ dimensions: 5 });

            const status = await waitForCompletion(Migration);

            assert.equal(status.status, "failed");
            assert.match(status.lastError, /Final replay failed/);
            assert.equal(settings.collection, "nodebb_knowledge");
            assert.equal(settings.embeddingDimensions, 3);
            assert.equal(calls.commits.length, 2);
            assert.deepEqual(calls.deleted, [
                calls.created[0].collection
            ]);
            assert.equal(calls.barriersStarted, 1);
            assert.equal(calls.barriersEnded, 1);
        });
    });
});
