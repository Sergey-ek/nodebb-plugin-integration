"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire")
    .noCallThru()
    .noPreserveCache();

function loadBootstrap(overrides = {}) {
    const settings = {
        collection: "nodebb_knowledge",
        embeddingDimensions: 1536,
        embeddingTargetDimensions: 1024,
        bootstrapMaxRetries: 2,
        embeddingModel: "Qwen3-Embedding-0.6B"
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
    let lockOwner = null;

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

            if (overrides.commit) {
                return overrides.commit(values, settings);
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
        getCollectionInfo: async collection => {
            calls.checkedCollection = collection;

            if (overrides.getCollectionInfo) {
                return overrides.getCollectionInfo(collection);
            }

            return null;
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

    const OperationLock = {
        acquire(name) {
            if (lockOwner) {
                throw new Error(
                    `Cannot start ${name}: ${lockOwner} operation is already running`
                );
            }

            lockOwner = name;
            let released = false;

            return () => {
                if (released) {
                    return false;
                }

                released = true;
                lockOwner = null;
                return true;
            };
        }
    };

    const Bootstrap = proxyquire("../src/ai/bootstrap", {
        "../config": Config,
        "../config/validation": {
            validateEmbeddingDimensions: value => {
                const number = Number(value);
                if (!Number.isSafeInteger(number) || number < 1) {
                    throw new Error("Invalid dimensions");
                }
                return number;
            },
            validateBootstrapRetries: value => {
                const number = Number(value);
                if (!Number.isSafeInteger(number) || number < 0 || number > 5) {
                    throw new Error("Invalid bootstrap retries");
                }
                return number;
            }
        },
        "../nodebb/posts": Posts,
        "./indexer": Indexer,
        "./qdrant": Qdrant,
        "./operation-lock": OperationLock
    });

    return {
        Bootstrap,
        calls,
        settings,
        getDirtyTracker: () => dirtyTracker,
        getLockOwner: () => lockOwner
    };
}

async function waitForCompletion(Bootstrap) {
    for (let i = 0; i < 1000; i += 1) {
        const status = Bootstrap.getStatus();

        if (status.status !== "running") {
            return status;
        }

        await new Promise(resolve => setTimeout(resolve, 5));
    }

    throw new Error("Bootstrap did not finish in time");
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

describe("Embedding bootstrap", () => {
    it("creates a unique collection, indexes the snapshot and activates it without deleting the old collection", async () => {
        const { Bootstrap, calls, settings } = loadBootstrap();

        const initial = Bootstrap.start();

        assert.equal(initial.status, "running");

        const status = await waitForCompletion(Bootstrap);

        assert.equal(status.status, "completed");
        assert.equal(status.phase, "finished");
        assert.equal(status.total, 2);
        assert.equal(status.processed, 2);
        assert.equal(status.failed, 0);
        assert.equal(status.oldCollection, "nodebb_knowledge");
        assert.equal(status.newDimensions, 1024);
        assert.equal(status.maxRetries, 2);

        assert.equal(calls.checkedCollection, "nodebb_knowledge");
        assert.equal(calls.created.length, 1);
        assert.equal(calls.created[0].dimensions, 1024);
        assert.match(
            calls.created[0].collection,
            /^nodebb_knowledge_bootstrap_\d+_[a-f0-9]+$/
        );

        assert.deepEqual(
            calls.indexed.map(item => item.pid),
            [1, 2]
        );

        assert.ok(calls.indexed.every(item =>
            item.collection === calls.created[0].collection &&
            item.dimensions === 1024 &&
            item.track === false
        ));

        assert.equal(settings.collection, calls.created[0].collection);
        assert.equal(settings.embeddingDimensions, 1024);

        // Bootstrap must never delete the old collection.
        assert.deepEqual(calls.deleted, []);
        assert.equal(calls.barriersStarted, 1);
        assert.equal(calls.barriersEnded, 1);
        assert.equal(Bootstrap.isRunning(), false);
    });

    it("retries only failed posts and reports exhausted retries while activating the collection", async () => {
        const attempts = new Map();

        const { Bootstrap, calls, settings } = loadBootstrap({
            indexPost: async pid => {
                attempts.set(pid, (attempts.get(pid) || 0) + 1);

                if (pid === 2) {
                    const error = new Error("Embedding service unavailable");
                    error.stage = "embeddings";
                    throw error;
                }

                return true;
            }
        });

        await withoutConsoleErrors(async () => {
            Bootstrap.start();

            const status = await waitForCompletion(Bootstrap);

            assert.equal(status.status, "completed_with_errors");
            assert.equal(status.total, 2);
            assert.equal(status.processed, 2);
            assert.equal(status.failed, 1);
            assert.equal(status.errors.length, 1);

            assert.deepEqual(status.errors[0], {
                pid: 2,
                stage: "embeddings",
                attempts: 3,
                message: "Embedding service unavailable"
            });

            assert.equal(attempts.get(1), 1);
            assert.equal(attempts.get(2), 3);
            assert.equal(status.attempts, 4);

            // Partial errors do not prevent activation.
            assert.equal(settings.collection, calls.created[0].collection);
            assert.equal(settings.embeddingDimensions, 1024);
            assert.deepEqual(calls.deleted, []);
        });
    });

    it("replays changes made during snapshot indexing and settings commit", async () => {
        let snapshotChangeAdded = false;

        const { Bootstrap, calls } = loadBootstrap({
            dirtyDuringIndex: ({ pid, options, markDirty }) => {
                if (!snapshotChangeAdded && pid === 1 && options.track === false) {
                    snapshotChangeAdded = true;
                    markDirty(77);
                }
            },

            beforeCommit: async ({ getDirtyTracker }) => {
                getDirtyTracker()?.(88);
            }
        });

        Bootstrap.start();

        const status = await waitForCompletion(Bootstrap);

        assert.equal(status.status, "completed");
        assert.equal(status.replayed, 2);

        assert.ok(calls.indexed.some(item => item.pid === 77));
        assert.ok(calls.indexed.some(item => item.pid === 88));

        assert.equal(calls.barriersStarted, 1);
        assert.equal(calls.barriersEnded, 1);
        assert.equal(Bootstrap.isRunning(), false);
    });

    it("preserves the original settings and removes only the inactive target after a commit failure", async () => {
        let commitCount = 0;

        const { Bootstrap, calls, settings } = loadBootstrap({
            commit: async (values, current) => {
                commitCount += 1;

                if (commitCount === 1) {
                    // Simulate settings persisted before the write failed.
                    current.collection = values.collection;
                    current.embeddingDimensions = values.dimensions;
                    throw new Error("Settings write failed");
                }

                current.collection = values.collection;
                current.embeddingDimensions = values.dimensions;
                return { ...current };
            }
        });

        await withoutConsoleErrors(async () => {
            Bootstrap.start();

            const status = await waitForCompletion(Bootstrap);

            assert.equal(status.status, "failed");
            assert.match(status.lastError, /Settings write failed/);

            assert.equal(settings.collection, "nodebb_knowledge");
            assert.equal(settings.embeddingDimensions, 1536);
            assert.equal(calls.commits.length, 2);
            assert.deepEqual(calls.deleted, [
                calls.created[0].collection
            ]);
            assert.equal(calls.barriersStarted, 1);
            assert.equal(calls.barriersEnded, 1);
        });
    });

    it("restores both original settings after a partial configuration write", async () => {
        let commitCount = 0;

        const { Bootstrap, calls, settings } = loadBootstrap({
            commit: async (values, current) => {
                commitCount += 1;

                if (commitCount === 1) {
                    // Simulate a partial write: collection changed, dimensions did not.
                    current.collection = values.collection;
                    throw new Error("Partial settings write failed");
                }

                current.collection = values.collection;
                current.embeddingDimensions = values.dimensions;
                return { ...current };
            }
        });

        await withoutConsoleErrors(async () => {
            Bootstrap.start();

            const status = await waitForCompletion(Bootstrap);

            assert.equal(status.status, "failed");
            assert.match(status.lastError, /Partial settings write failed/);
            assert.equal(settings.collection, "nodebb_knowledge");
            assert.equal(settings.embeddingDimensions, 1536);
            assert.equal(calls.commits.length, 2);
            assert.deepEqual(calls.deleted, [calls.created[0].collection]);
            assert.equal(calls.barriersStarted, 1);
            assert.equal(calls.barriersEnded, 1);
        });
    });

    it("records the starting stage when indexing fails before reporting a stage", async () => {
        const { Bootstrap, calls, settings } = loadBootstrap({
            indexPost: async () => {
                throw new Error("Indexer rejected the post before starting a stage");
            }
        });
        settings.bootstrapMaxRetries = 0;

        await withoutConsoleErrors(async () => {
            Bootstrap.start();

            const status = await waitForCompletion(Bootstrap);

            assert.equal(status.status, "completed_with_errors");
            assert.equal(status.failed, 2);
            assert.equal(status.errors.length, 2);
            assert.ok(status.errors.every(error =>
                error.stage === "starting" &&
                error.attempts === 1 &&
                error.message === "Indexer rejected the post before starting a stage"
            ));
            assert.equal(calls.indexed.length, 2);
        });
    });

    it("does not create a collection when the embedding model is not configured", async () => {
        const { Bootstrap, calls, settings } = loadBootstrap();

        settings.embeddingModel = "";

        Bootstrap.start();

        const status = await waitForCompletion(Bootstrap);

        assert.equal(status.status, "failed");
        assert.match(status.lastError, /Embedding model is not configured/);
        assert.equal(calls.created.length, 0);
        assert.deepEqual(calls.deleted, []);
        assert.equal(Bootstrap.isRunning(), false);
    });

    it("does not create a collection when collection creation fails", async () => {
        const { Bootstrap, calls } = loadBootstrap({
            createCollection: async () => {
                throw new Error("Qdrant unavailable");
            }
        });

        Bootstrap.start();

        const status = await waitForCompletion(Bootstrap);

        assert.equal(status.status, "failed");
        assert.match(status.lastError, /Qdrant unavailable/);
        assert.equal(calls.indexed.length, 0);
        assert.deepEqual(calls.deleted, []);
    });

    it("rejects a parallel bootstrap and releases the lock after completion", async () => {
        let resolveSnapshot;

        const snapshot = new Promise(resolve => {
            resolveSnapshot = resolve;
        });

        const { Bootstrap, getLockOwner } = loadBootstrap({
            getAllPostIds: () => snapshot
        });

        Bootstrap.start();

        assert.equal(getLockOwner(), "bootstrap");

        assert.throws(
            () => Bootstrap.start(),
            /already running/
        );

        resolveSnapshot([]);

        const status = await waitForCompletion(Bootstrap);

        assert.equal(status.status, "completed");
        assert.equal(getLockOwner(), null);
        assert.equal(Bootstrap.isRunning(), false);
    });
});
