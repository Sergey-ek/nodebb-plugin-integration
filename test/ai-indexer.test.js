"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();

function loadIndexer(overrides = {}) {
    const calls = {
        deleted: [],
        upserted: [],
        operations: [],
        contentReads: 0,
        topicReads: 0,
        embeddingOptions: [],
        ensureOptions: [],
        upsertOptions: [],
        deleteOptions: [],
        metadataUpdates: [],
        metadataOptions: []
    };

    const settings = {
        embeddingDimensions: 3,
        excludedCategories: []
    };

    const stubs = {
        "../config": {
            get: async () => settings
        },
        "../nodebb/posts": {
            getPostMeta: async pid => ({
                pid,
                tid: 20,
                uid: 2,
                timestamp: 1700000000000,
                deleted: 0
            }),
            getPostContent: async () => {
                calls.contentReads++;
                return { content: "Test post content" };
            }
        },
        "../nodebb/topics": {
            getTopic: async tid => {
                calls.topicReads++;
                return {
                    tid,
                    cid: 3,
                    title: "Test topic title",
                    deleted: 0
                };
            }
        },
        "./embeddings": {
            preparePost: () => "Test post content",
            create: async (input, options) => {
                calls.embeddingOptions.push(options);
                const dimensions = options?.dimensions || 3;
                return Array.from(
                    { length: dimensions },
                    (_, index) => (index + 1) / 10
                );
            }
        },
        "./qdrant": {
            deletePoints: async (ids, options) => {
                calls.deleted.push(ids);
                calls.deleteOptions.push(options);
                calls.operations.push("delete");
            },
            ensureCollection: async options => {
                calls.ensureOptions.push(options);
            },
            overwritePayload: async (points, payload, options) => {
                calls.metadataUpdates.push({ points, payload });
                calls.metadataOptions.push(options);
                calls.operations.push("metadata");
                return true;
            },
            upsert: async (points, options) => {
                calls.upserted.push(points);
                calls.upsertOptions.push(options);
                calls.operations.push("upsert");
            }
        },
        ...overrides
    };

    return {
        Indexer: proxyquire("../src/ai/indexer", stubs),
        calls,
        settings
    };
}

describe("AI indexer", () => {
    it("removes a post from Qdrant when its topic is deleted", async () => {
        const { Indexer, calls } = loadIndexer({
            "../nodebb/topics": {
                getTopic: async tid => ({ tid, deleted: 1 })
            }
        });

        assert.equal(await Indexer.indexPost(10), false);
        assert.equal(calls.topicReads, 0);
        assert.equal(calls.contentReads, 0);
        assert.equal(calls.upserted.length, 0);
        assert.equal(calls.deleted.length, 1);
    });

    it("removes a post when its topic no longer exists", async () => {
        const { Indexer, calls } = loadIndexer({
            "../nodebb/topics": {
                getTopic: async () => null
            }
        });

        assert.equal(await Indexer.indexPost(10), false);
        assert.equal(calls.contentReads, 0);
        assert.equal(calls.upserted.length, 0);
        assert.equal(calls.deleted.length, 1);
    });

    it("does not index a deleted post", async () => {
        const { Indexer, calls } = loadIndexer({
            "../nodebb/posts": {
                getPostMeta: async pid => ({
                    pid,
                    tid: 20,
                    uid: 2,
                    deleted: 1
                }),
                getPostContent: async () => {
                    calls.contentReads++;
                    return { content: "Deleted content" };
                }
            }
        });

        assert.equal(await Indexer.indexPost(10), false);
        assert.equal(calls.topicReads, 0);
        assert.equal(calls.contentReads, 0);
        assert.equal(calls.upserted.length, 0);
        assert.equal(calls.deleted.length, 1);
    });

    it("reports each successful indexing stage and its duration", async () => {
        const { Indexer } = loadIndexer();
        const started = [];
        const completed = [];

        assert.equal(await Indexer.indexPost(10, {
            onStage: (stage, durationMs) => {
                if (durationMs === undefined) {
                    started.push(stage);
                } else {
                    completed.push({ stage, durationMs });
                }
            }
        }), true);

        const expected = [
            "post_metadata",
            "post_validation",
            "topic",
            "config",
            "post_content",
            "prepare_post",
            "embeddings",
            "embedding_validation",
            "qdrant_ensure",
            "qdrant_upsert"
        ];

        assert.deepEqual(started, expected);
        assert.deepEqual(completed.map(item => item.stage), expected);
        assert.ok(completed.every(item => (
            Number.isFinite(item.durationMs) && item.durationMs >= 0
        )));
    });

    it("continues indexing when a diagnostic callback throws", async () => {
        const { Indexer, calls } = loadIndexer();

        assert.equal(await Indexer.indexPost(10, {
            onStage: () => {
                throw new Error("Diagnostic callback failed");
            }
        }), true);

        assert.equal(calls.upserted.length, 1);
    });

    it("reports invalid metadata as a post_validation failure", async () => {
        const { Indexer } = loadIndexer({
            "../nodebb/posts": {
                getPostMeta: async pid => ({
                    pid,
                    tid: 0,
                    uid: 2,
                    deleted: 0
                })
            }
        });

        await assert.rejects(
            Indexer.indexPost(10, {
                onStage: () => {}
            }),
            error => (
                error.stage === "post_validation" &&
                error.pid === 10 &&
                error.originalMessage === "Invalid post metadata for post 10"
            )
        );
    });

    it("indexes a post from an active topic", async () => {
        const { Indexer, calls } = loadIndexer();

        assert.equal(await Indexer.indexPost(10), true);
        assert.equal(calls.topicReads, 1);
        assert.equal(calls.contentReads, 1);
        assert.equal(calls.upserted.length, 1);

        const point = calls.upserted[0][0];
        assert.equal(point.payload.pid, 10);
        assert.equal(point.payload.tid, 20);
        assert.equal(point.payload.uid, 2);
        assert.equal(point.payload.cid, 3);
        assert.equal(point.payload.timestamp, 1700000000000);
        assert.equal(point.payload.title, "Test topic title");
        assert.equal(point.payload.url, "/post/10");
        assert.deepEqual(point.vector, [0.1, 0.2, 0.3]);
    });

    it("refreshes the complete payload without reading content or creating embeddings", async () => {
        const { Indexer, calls } = loadIndexer();

        const result = await Indexer.updatePostMetadata(
            10,
            "existing-point",
            { collection: "nodebb_knowledge" }
        );

        assert.deepEqual(result, {
            updated: true,
            skipped: false
        });

        assert.deepEqual(calls.metadataUpdates, [{
            points: ["existing-point"],
            payload: {
                type: "post",
                pid: 10,
                tid: 20,
                uid: 2,
                cid: 3,
                timestamp: 1700000000000,
                title: "Test topic title",
                url: "/post/10"
            }
        }]);

        assert.equal(calls.contentReads, 0);
        assert.equal(calls.embeddingOptions.length, 0);
        assert.equal(calls.upserted.length, 0);
        assert.equal(calls.deleted.length, 0);
        assert.deepEqual(calls.metadataOptions[0], {
            collection: "nodebb_knowledge"
        });
    });

    it("refreshes metadata even when the category is excluded", async () => {
        const { Indexer, calls, settings } = loadIndexer();
        settings.excludedCategories = [3];

        const result = await Indexer.updatePostMetadata(10, "existing-point");

        assert.equal(result.updated, true);
        assert.equal(calls.metadataUpdates.length, 1);
        assert.equal(calls.deleted.length, 0);
    });

    it("preserves the Qdrant point when the post no longer exists", async () => {
        const { Indexer, calls } = loadIndexer({
            "../nodebb/posts": {
                getPostMeta: async () => null
            }
        });

        const result = await Indexer.updatePostMetadata(10, "existing-point");

        assert.deepEqual(result, {
            updated: false,
            skipped: true,
            reason: "post_missing_or_deleted"
        });

        assert.equal(calls.metadataUpdates.length, 0);
        assert.equal(calls.deleted.length, 0);
        assert.equal(calls.upserted.length, 0);
    });

    it("removes a post when its topic has no valid category", async () => {
        const { Indexer, calls } = loadIndexer({
            "../nodebb/topics": {
                getTopic: async tid => ({ tid, deleted: 0 })
            }
        });

        assert.equal(await Indexer.indexPost(10), false);
        assert.equal(calls.contentReads, 0);
        assert.equal(calls.upserted.length, 0);
        assert.equal(calls.deleted.length, 1);
    });

    it("does not index posts from excluded topic categories", async () => {
        const { Indexer, calls, settings } = loadIndexer();
        settings.excludedCategories = [3];

        assert.equal(await Indexer.indexPost(10), false);
        assert.equal(calls.topicReads, 1);
        assert.equal(calls.contentReads, 0);
        assert.equal(calls.upserted.length, 0);
        assert.equal(calls.deleted.length, 1);
    });

    it("continues batch indexing when a dependency throws a non-Error value", async () => {
        const { Indexer, calls } = loadIndexer({
            "../nodebb/posts": {
                getPostMeta: async pid => {
                    if (pid === 10) {
                        throw null;
                    }

                    return {
                        pid,
                        tid: 20,
                        uid: 2,
                        deleted: 0
                    };
                },
                getPostContent: async () => ({
                    content: "Test post content"
                })
            }
        });

        const results = await Indexer.indexPosts([10, 11]);

        assert.equal(results.length, 2);
        assert.equal(results[0].pid, 10);
        assert.equal(results[0].indexed, false);
        assert.equal(results[1].pid, 11);
        assert.equal(results[1].indexed, true);
        assert.equal(calls.upserted.length, 1);
    });

    it("serializes deletion after an in-flight index operation", async () => {
        let resolveEmbedding;
        let notifyEmbeddingStarted;

        const embeddingPromise = new Promise(resolve => {
            resolveEmbedding = resolve;
        });

        const embeddingStarted = new Promise(resolve => {
            notifyEmbeddingStarted = resolve;
        });

        const { Indexer, calls } = loadIndexer({
            "./embeddings": {
                preparePost: () => "Test post content",
                create: () => {
                    notifyEmbeddingStarted();
                    return embeddingPromise;
                }
            }
        });

        const indexing = Indexer.indexPost(10);

        await embeddingStarted;

        const removal = Indexer.removePost(10);

        assert.deepEqual(calls.operations, []);

        resolveEmbedding([0.1, 0.2, 0.3]);

        assert.equal(await indexing, true);
        assert.equal(await removal, true);
        assert.deepEqual(calls.operations, ["upsert", "delete"]);
    });

    it("indexes posts created by the system user with uid 0", async () => {
        const { Indexer, calls } = loadIndexer({
            "../nodebb/posts": {
                getPostMeta: async pid => ({
                    pid,
                    tid: 20,
                    uid: 0,
                    deleted: 0
                }),
                getPostContent: async () => ({
                    content: "System post content"
                })
            }
        });

        assert.equal(await Indexer.indexPost(10), true);
        assert.equal(calls.upserted.length, 1);
        assert.equal(calls.upserted[0][0].payload.uid, 0);
    });


    it("indexes into a temporary collection with temporary dimensions", async () => {
        const { Indexer, calls, settings } = loadIndexer();

        assert.equal(
            await Indexer.indexPost(10, {
                collection: "nodebb_knowledge_migration",
                dimensions: 5
            }),
            true
        );

        assert.equal(settings.embeddingDimensions, 3);
        assert.deepEqual(calls.embeddingOptions[0], { dimensions: 5 });
        assert.deepEqual(calls.ensureOptions[0], {
            collection: "nodebb_knowledge_migration",
            dimensions: 5
        });
        assert.deepEqual(calls.upsertOptions[0], {
            collection: "nodebb_knowledge_migration",
            dimensions: 5
        });
        assert.equal(calls.upserted[0][0].vector.length, 5);
    });

    it("deletes a post from a specified migration collection", async () => {
        const { Indexer, calls } = loadIndexer();

        assert.equal(
            await Indexer.removePost(10, {
                collection: "nodebb_knowledge_migration"
            }),
            true
        );

        assert.deepEqual(calls.deleteOptions[0], {
            collection: "nodebb_knowledge_migration"
        });
    });

    it("tracks normal index and removal operations synchronously", async () => {
        const { Indexer } = loadIndexer();
        const dirty = [];

        Indexer.setDirtyTracker(pid => dirty.push(pid));

        const indexing = Indexer.indexPost(10);
        assert.deepEqual(dirty, [10]);
        await indexing;

        const removal = Indexer.removePost(11);
        assert.deepEqual(dirty, [10, 11]);
        await removal;

        Indexer.setDirtyTracker(null);
    });

    it("does not track migration replay operations when track is false", async () => {
        const { Indexer } = loadIndexer();
        const dirty = [];

        Indexer.setDirtyTracker(pid => dirty.push(pid));

        await Indexer.indexPost(10, {
            collection: "nodebb_knowledge_migration",
            dimensions: 5,
            track: false
        });

        await Indexer.removePost(11, {
            collection: "nodebb_knowledge_migration",
            track: false
        });

        assert.deepEqual(dirty, []);

        Indexer.setDirtyTracker(null);
    });

    it("rejects invalid migration options", async () => {
        const { Indexer } = loadIndexer();

        await assert.rejects(
            Indexer.indexPost(10, { dimensions: 0 }),
            /Invalid embedding dimensions/
        );

        await assert.rejects(
            Indexer.indexPost(10, { collection: "" }),
            /Invalid Qdrant collection name/
        );
    });

    it("indexes independently of the obsolete global provider setting", async () => {
        const { Indexer, calls } = loadIndexer({
            "../config": {
                get: async () => ({
                    embeddingDimensions: 3,
                    excludedCategories: []
                })
            }
        });

        assert.equal(await Indexer.indexPost(10), true);
        assert.equal(calls.topicReads, 1);
        assert.equal(calls.contentReads, 1);
        assert.equal(calls.upserted.length, 1);
    });
});
