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
        topicReads: 0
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
                return { tid, cid: 3, deleted: 0 };
            }
        },
        "./embeddings": {
            preparePost: () => "Test post content",
            create: async () => [0.1, 0.2, 0.3]
        },
        "./qdrant": {
            deletePoints: async ids => {
                calls.deleted.push(ids);
                calls.operations.push("delete");
            },
            ensureCollection: async () => {},
            upsert: async points => {
                calls.upserted.push(points);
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
        assert.deepEqual(point.vector, [0.1, 0.2, 0.3]);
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
