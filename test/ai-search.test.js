"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();

function loadSearch(overrides = {}) {
    const calls = {
        postReads: [],
        topicReads: [],
        postAcl: [],
        topicAcl: []
    };

    const settings = {
        embeddingDimensions: 3,
        excludedCategories: []
    };

    const stubs = {
        "../config": {
            get: async () => settings
        },
        "./embeddings": {
            create: async () => [0.1, 0.2, 0.3]
        },
        "./qdrant": {
            search: async () => [{
                score: 0.95,
                payload: {
                    type: "post",
                    pid: 10,
                    tid: 20,
                    cid: 3,
                    timestamp: 1700000000000,
                    title: "Stored topic title",
                    url: "/post/10"
                }
            }]
        },
        "../nodebb/posts": {
            getPosts: async (pids, uid) => {
                calls.postReads.push({ pids, uid });

                return [{
                    pid: 10,
                    tid: 20,
                    uid: 2,
                    timestamp: 1700000000000,
                    deleted: 0,
                    content: "Visible post"
                }];
            }
        },
        "../nodebb/topics": {
            getTopics: async tids => {
                calls.topicReads.push(tids);

                return [{
                    tid: 20,
                    cid: 3,
                    title: "Current topic title",
                    deleted: 0
                }];
            }
        },
        "../nodebb/privileges": {
            canReadPost: async (pid, uid) => {
                calls.postAcl.push({ pid, uid });
                return true;
            },
            canReadTopic: async (tid, uid) => {
                calls.topicAcl.push({ tid, uid });
                return true;
            }
        },
        ...overrides
    };

    return {
        Search: proxyquire("../src/ai/search", stubs),
        calls,
        settings
    };
}

describe("AI semantic search", () => {
    it("returns a post only after both ACL checks pass", async () => {
        const { Search, calls } = loadSearch();

        const result = await Search.search("test query", 5, 5);

        assert.equal(result.length, 1);
        assert.equal(result[0].pid, 10);
        assert.equal(result[0].tid, 20);
        assert.equal(result[0].cid, 3);
        assert.equal(result[0].timestamp, 1700000000000);
        assert.equal(result[0].title, "Current topic title");
        assert.equal(result[0].url, "/post/10");
        assert.equal(result[0].content, "Visible post");

        assert.deepEqual(calls.postAcl, [{ pid: 10, uid: 5 }]);
        assert.deepEqual(calls.topicAcl, [{ tid: 20, uid: 5 }]);
        assert.deepEqual(calls.postReads, [{
            pids: [10],
            uid: 5
        }]);
        assert.deepEqual(calls.topicReads, [[20]]);
    });

    it("does not retrieve post content when post ACL denies access", async () => {
        const { Search, calls } = loadSearch({
            "../nodebb/privileges": {
                canReadPost: async () => false,
                canReadTopic: async () => true
            }
        });

        assert.deepEqual(await Search.search("test query", 5), []);
        assert.equal(calls.postReads.length, 0);
        assert.equal(calls.topicReads.length, 0);
    });

    it("does not retrieve post content when topic ACL denies access", async () => {
        const { Search, calls } = loadSearch({
            "../nodebb/privileges": {
                canReadPost: async () => true,
                canReadTopic: async () => false
            }
        });

        assert.deepEqual(await Search.search("test query", 5), []);
        assert.equal(calls.postReads.length, 0);
        assert.equal(calls.topicReads.length, 0);
    });

    it("rejects a post whose current topic differs from Qdrant metadata", async () => {
        const { Search } = loadSearch({
            "../nodebb/posts": {
                getPosts: async () => [{
                    pid: 10,
                    tid: 99,
                    uid: 2,
                    deleted: 0,
                    content: "Content from another topic"
                }]
            }
        });

        assert.deepEqual(await Search.search("test query", 5), []);
    });

    it("rejects a post whose current category differs from Qdrant metadata", async () => {
        const { Search } = loadSearch({
            "../nodebb/topics": {
                getTopics: async () => [{
                    tid: 20,
                    cid: 99,
                    deleted: 0
                }]
            }
        });

        assert.deepEqual(await Search.search("test query", 5), []);
    });

    it("rejects deleted posts returned by NodeBB", async () => {
        const { Search } = loadSearch({
            "../nodebb/posts": {
                getPosts: async () => [{
                    pid: 10,
                    tid: 20,
                    uid: 2,
                    deleted: 1,
                    content: "Deleted content"
                }]
            }
        });

        assert.deepEqual(await Search.search("test query", 5), []);
    });

    it("rejects deleted topics returned by NodeBB", async () => {
        const { Search } = loadSearch({
            "../nodebb/topics": {
                getTopics: async () => [{
                    tid: 20,
                    cid: 3,
                    deleted: 1
                }]
            }
        });

        assert.deepEqual(await Search.search("test query", 5), []);
    });

    it("rejects posts in currently excluded categories", async () => {
        const { Search, settings } = loadSearch();

        settings.excludedCategories = [3];

        assert.deepEqual(await Search.search("test query", 5), []);
    });

    it("continues scanning candidates when earlier posts are stale", async () => {
        const candidates = [
            {
                score: 0.99,
                payload: {
                    type: "post",
                    pid: 10,
                    tid: 20,
                    cid: 3
                }
            },
            {
                score: 0.90,
                payload: {
                    type: "post",
                    pid: 11,
                    tid: 21,
                    cid: 3
                }
            }
        ];

        const { Search, calls } = loadSearch({
            "./qdrant": {
                search: async () => candidates
            },
            "../nodebb/posts": {
                getPosts: async () => [{
                    pid: 11,
                    tid: 21,
                    uid: 2,
                    deleted: 0,
                    content: "Valid later post"
                }]
            },
            "../nodebb/topics": {
                getTopics: async () => [{
                    tid: 21,
                    cid: 3,
                    deleted: 0
                }]
            }
        });

        const result = await Search.search("test query", 5, 1);

        assert.equal(result.length, 1);
        assert.equal(result[0].pid, 11);
        assert.equal(result[0].content, "Valid later post");

        assert.deepEqual(
            calls.postAcl.map(item => item.pid),
            [10, 11]
        );
        assert.deepEqual(
            calls.topicAcl.map(item => item.tid),
            [20, 21]
        );
    });

    it("rejects malformed Qdrant candidates", async () => {
        const { Search } = loadSearch({
            "./qdrant": {
                search: async () => [
                    { payload: { type: "topic", pid: 10, tid: 20, cid: 3 } },
                    { payload: { type: "post", pid: 0, tid: 20, cid: 3 } },
                    { payload: { type: "post", pid: 10, tid: 20, cid: 0 } }
                ]
            }
        });

        assert.deepEqual(await Search.search("test query", 5), []);
    });

    it("returns no results when the topic lookup is malformed", async () => {
        const { Search } = loadSearch({
            "../nodebb/topics": {
                getTopics: async () => null
            }
        });

        assert.deepEqual(await Search.search("test query", 5), []);
    });

    it("searches independently of the obsolete global provider setting", async () => {
        const { Search } = loadSearch({
            "../config": {
                get: async () => ({
                    embeddingDimensions: 3,
                    excludedCategories: []
                })
            }
        });

        const result = await Search.search("test query", 5);

        assert.equal(result.length, 1);
        assert.equal(result[0].pid, 10);
    });
});
