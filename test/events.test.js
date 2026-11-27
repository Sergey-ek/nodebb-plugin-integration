"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();

function loadEvents(overrides = {}) {
    const calls = {
        removed: [],
        indexed: [],
        indexedPosts: [],
        topicReads: []
    };

    const Events = proxyquire("../src/events", {
        "../ai/indexer": {
            removePost: async pid => {
                calls.removed.push(pid);
                if (overrides.removePost) {
                    await overrides.removePost(pid);
                }
            },
            indexPost: async pid => {
                calls.indexed.push(pid);
                if (overrides.indexPost) {
                    await overrides.indexPost(pid);
                }
            },
            indexPosts: async pids => {
                calls.indexedPosts.push(pids);
                if (overrides.indexPosts) {
                    await overrides.indexPosts(pids);
                }
            }
        },
        "../nodebb/topics": {
            getTopicPids: async tid => {
                calls.topicReads.push(tid);
                if (overrides.getTopicPids) {
                    return overrides.getTopicPids(tid);
                }
                return [10, 11, 12];
            }
        }
    });

    return { Events, calls };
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

describe("NodeBB post events", () => {
    for (const event of ["postSave", "postEdit", "postRestore"]) {
        it(`${event} indexes the post`, async () => {
            const { Events, calls } = loadEvents();
            const data = { post: { pid: 42, tid: 7 }, uid: 1 };

            const result = await Events[event](data);

            assert.equal(result, data);
            assert.deepEqual(calls.indexed, [42]);
            assert.deepEqual(calls.removed, []);
        });
    }

    it("postDelete removes the post vector", async () => {
        const { Events, calls } = loadEvents();
        const data = { post: { pid: 42 }, uid: 1 };

        const result = await Events.postDelete(data);

        assert.equal(result, data);
        assert.deepEqual(calls.removed, [42]);
        assert.deepEqual(calls.indexed, []);
    });

    it("supports a top-level PID fallback", async () => {
        const { Events, calls } = loadEvents();

        await Events.postSave({ pid: 51 });

        assert.deepEqual(calls.indexed, [51]);
    });

    it("ignores invalid post event payloads", async () => {
        const { Events, calls } = loadEvents();

        for (const data of [
            null,
            undefined,
            {},
            { post: {} },
            { post: { pid: 0 } },
            { post: { pid: -1 } },
            { post: { pid: "invalid" } },
            { pid: Number.MAX_SAFE_INTEGER + 1 }
        ]) {
            await Events.postSave(data);
            await Events.postDelete(data);
        }

        assert.deepEqual(calls.indexed, []);
        assert.deepEqual(calls.removed, []);
    });

    it("returns the original payload when indexing fails", async () => {
        const { Events, calls } = loadEvents({
            indexPost: async () => {
                throw new Error("Indexer unavailable");
            }
        });
        const data = { post: { pid: 42 } };

        const result = await withoutConsoleErrors(
            () => Events.postSave(data)
        );

        assert.equal(result, data);
        assert.deepEqual(calls.indexed, [42]);
    });

    it("returns the original payload when removal fails", async () => {
        const { Events, calls } = loadEvents({
            removePost: async () => {
                throw new Error("Qdrant unavailable");
            }
        });
        const data = { post: { pid: 42 } };

        const result = await withoutConsoleErrors(
            () => Events.postDelete(data)
        );

        assert.equal(result, data);
        assert.deepEqual(calls.removed, [42]);
    });
});

describe("NodeBB posts purge event", () => {
    it("removes unique post IDs from object and scalar entries", async () => {
        const { Events, calls } = loadEvents();
        const data = {
            posts: [
                { pid: 10 },
                { pid: 11 },
                12,
                { pid: 10 },
                11,
                { pid: 0 },
                { pid: "invalid" },
                null
            ],
            uid: 1
        };

        const result = await Events.postsPurge(data);

        assert.equal(result, data);
        assert.deepEqual(calls.removed, [10, 11, 12]);
    });

    it("continues purging after an individual removal fails", async () => {
        const { Events, calls } = loadEvents({
            removePost: async pid => {
                if (pid === 11) {
                    throw new Error("Qdrant unavailable");
                }
            }
        });
        const data = {
            posts: [{ pid: 10 }, { pid: 11 }, { pid: 12 }]
        };

        const result = await withoutConsoleErrors(
            () => Events.postsPurge(data)
        );

        assert.equal(result, data);
        assert.deepEqual(calls.removed, [10, 11, 12]);
    });

    it("ignores missing or invalid posts arrays", async () => {
        const { Events, calls } = loadEvents();

        for (const data of [null, undefined, {}, { posts: null }, { posts: "10" }]) {
            await Events.postsPurge(data);
        }

        assert.deepEqual(calls.removed, []);
    });
});

describe("NodeBB topic events", () => {
    it("removes all topic post vectors on deletion", async () => {
        const { Events, calls } = loadEvents();
        const data = { topic: { tid: 20 }, uid: 1 };

        const result = await Events.topicDelete(data);

        assert.equal(result, data);
        assert.deepEqual(calls.topicReads, [20]);
        assert.deepEqual(calls.removed, [10, 11, 12]);
        assert.deepEqual(calls.indexedPosts, []);
    });

    it("reindexes all topic posts on restoration", async () => {
        const { Events, calls } = loadEvents();
        const data = { topic: { tid: 20 }, uid: 1 };

        const result = await Events.topicRestore(data);

        assert.equal(result, data);
        assert.deepEqual(calls.topicReads, [20]);
        assert.deepEqual(calls.indexedPosts, [[10, 11, 12]]);
        assert.deepEqual(calls.removed, []);
    });

    it("supports a top-level TID fallback", async () => {
        const { Events, calls } = loadEvents();

        await Events.topicDelete({ tid: 25 });

        assert.deepEqual(calls.topicReads, [25]);
        assert.deepEqual(calls.removed, [10, 11, 12]);
    });

    it("ignores invalid topic event payloads", async () => {
        const { Events, calls } = loadEvents();

        for (const data of [
            null,
            undefined,
            {},
            { topic: {} },
            { topic: { tid: 0 } },
            { topic: { tid: -1 } },
            { topic: { tid: "invalid" } },
            { tid: Number.MAX_SAFE_INTEGER + 1 }
        ]) {
            await Events.topicDelete(data);
            await Events.topicRestore(data);
        }

        assert.deepEqual(calls.topicReads, []);
        assert.deepEqual(calls.removed, []);
        assert.deepEqual(calls.indexedPosts, []);
    });

    it("continues removing topic posts after an individual failure", async () => {
        const { Events, calls } = loadEvents({
            removePost: async pid => {
                if (pid === 11) {
                    throw new Error("Qdrant unavailable");
                }
            }
        });

        await withoutConsoleErrors(
            () => Events.topicDelete({ topic: { tid: 20 } })
        );

        assert.deepEqual(calls.removed, [10, 11, 12]);
    });

    it("handles topic lookup failures without rejecting the hook", async () => {
        const { Events, calls } = loadEvents({
            getTopicPids: async () => {
                throw new Error("NodeBB database unavailable");
            }
        });
        const data = { topic: { tid: 20 } };

        const result = await withoutConsoleErrors(
            () => Events.topicDelete(data)
        );

        assert.equal(result, data);
        assert.deepEqual(calls.topicReads, [20]);
        assert.deepEqual(calls.removed, []);
    });

    it("handles topic restoration indexing failures", async () => {
        const { Events, calls } = loadEvents({
            indexPosts: async () => {
                throw new Error("Indexer unavailable");
            }
        });
        const data = { topic: { tid: 20 } };

        const result = await withoutConsoleErrors(
            () => Events.topicRestore(data)
        );

        assert.equal(result, data);
        assert.deepEqual(calls.topicReads, [20]);
        assert.deepEqual(calls.indexedPosts, [[10, 11, 12]]);
    });

    it("processes topic events without a global provider setting", async () => {
        const { Events, calls } = loadEvents();

        await Events.topicDelete({ topic: { tid: 20 } });
        await Events.topicRestore({ topic: { tid: 20 } });

        assert.deepEqual(calls.topicReads, [20, 20]);
        assert.deepEqual(calls.removed, [10, 11, 12]);
        assert.deepEqual(calls.indexedPosts, [[10, 11, 12]]);
    });
});

describe("NodeBB topic move event", () => {
    it("reindexes all posts after a topic is moved", async () => {
        const { Events, calls } = loadEvents();
        const data = {
            tid: 20,
            fromCid: 3,
            toCid: 5,
            uid: 1
        };

        const result = await Events.topicMove(data);

        assert.equal(result, data);
        assert.deepEqual(calls.topicReads, [20]);
        assert.deepEqual(calls.indexedPosts, [[10, 11, 12]]);
        assert.deepEqual(calls.removed, []);
    });

    it("supports the actual NodeBB topic.move payload", async () => {
        const { Events, calls } = loadEvents();
        const data = {
            tid: 25,
            fromCid: 3,
            toCid: 7,
            uid: 1
        };

        await Events.topicMove(data);

        assert.deepEqual(calls.topicReads, [25]);
        assert.deepEqual(calls.indexedPosts, [[10, 11, 12]]);
    });

    it("ignores invalid topic move payloads", async () => {
        const { Events, calls } = loadEvents();

        for (const data of [
            null,
            undefined,
            {},
            { tid: 0 },
            { tid: -1 },
            { tid: "invalid" },
            { tid: Number.MAX_SAFE_INTEGER + 1 }
        ]) {
            await Events.topicMove(data);
        }

        assert.deepEqual(calls.topicReads, []);
        assert.deepEqual(calls.indexedPosts, []);
    });

    it("handles topic PID lookup failures without rejecting the hook", async () => {
        const { Events, calls } = loadEvents({
            getTopicPids: async () => {
                throw new Error("NodeBB database unavailable");
            }
        });
        const data = { tid: 20, fromCid: 3, toCid: 5 };

        const result = await withoutConsoleErrors(
            () => Events.topicMove(data)
        );

        assert.equal(result, data);
        assert.deepEqual(calls.topicReads, [20]);
        assert.deepEqual(calls.indexedPosts, []);
    });

    it("handles indexing failures without rejecting the hook", async () => {
        const { Events, calls } = loadEvents({
            indexPosts: async () => {
                throw new Error("Qdrant unavailable");
            }
        });
        const data = { tid: 20, fromCid: 3, toCid: 5 };

        const result = await withoutConsoleErrors(
            () => Events.topicMove(data)
        );

        assert.equal(result, data);
        assert.deepEqual(calls.topicReads, [20]);
        assert.deepEqual(calls.indexedPosts, [[10, 11, 12]]);
    });
});
