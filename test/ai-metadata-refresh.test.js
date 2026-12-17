 "use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();

function load(overrides = {}) {
    let owner = overrides.lockOwner || null;
    const calls = {
        acquired: [],
        released: 0,
        counts: [],
        scrolls: [],
        updates: []
    };

    const pages = overrides.pages || [{
        points: [
            { id: "p1", payload: { pid: 1 } },
            { id: "p2", payload: { pid: 2 } }
        ],
        next_page_offset: null
    }];
    let pageIndex = 0;

    const Config = {
        get: async () => ({
            collection: "nodebb_knowledge",
            ...overrides.settings
        })
    };

    const Qdrant = {
        countPosts: async collection => {
            calls.counts.push(collection);
            return overrides.countPosts
                ? overrides.countPosts(collection)
                : 2;
        },
        scrollPosts: async (offset, limit, options) => {
            calls.scrolls.push({ offset, limit, options });
            if (overrides.scrollPosts) {
                return overrides.scrollPosts(offset, limit, options);
            }
            return pages[pageIndex++] || {
                points: [],
                next_page_offset: null
            };
        }
    };

    const Indexer = {
        updatePostMetadata: async (pid, pointId, options) => {
            calls.updates.push({ pid, pointId, options });
            if (overrides.updatePostMetadata) {
                return overrides.updatePostMetadata(pid, pointId, options);
            }
            options.onStage?.("metadata_qdrant");
            return { updated: true, skipped: false };
        }
    };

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
                if (released) return false;
                released = true;
                owner = null;
                calls.released++;
                return true;
            };
        }
    };

    const Metadata = proxyquire("../src/ai/metadata-refresh", {
        "../config": Config,
        "./qdrant": Qdrant,
        "./indexer": Indexer,
        "./operation-lock": OperationLock
    });

    return {
        Metadata,
        calls,
        getOwner: () => owner
    };
}

async function completed(Metadata) {
    for (let i = 0; i < 1000; i++) {
        const status = Metadata.getStatus();
        if (status.status !== "running") return status;
        await new Promise(resolve => setImmediate(resolve));
    }
    throw new Error("Metadata refresh did not finish");
}

describe("AI metadata refresh", () => {
    it("refreshes posts across pages using the active collection", async () => {
        const { Metadata, calls, getOwner } = load({
            pages: [
                {
                    points: [{ id: "p1", payload: { pid: 10 } }],
                    next_page_offset: "cursor-1"
                },
                {
                    points: [{ id: "p2", payload: { pid: 11 } }],
                    next_page_offset: null
                }
            ]
        });

        assert.equal(Metadata.start().status, "running");
        assert.equal(getOwner(), "metadata-refresh");

        const status = await completed(Metadata);

        assert.equal(status.status, "completed");
        assert.equal(status.total, 2);
        assert.equal(status.processed, 2);
        assert.equal(status.updated, 2);
        assert.equal(status.skipped, 0);
        assert.equal(status.failed, 0);
        assert.equal(status.currentPid, null);
        assert.equal(status.currentStage, null);
        assert.ok(status.startedAt);
        assert.ok(status.finishedAt);

        assert.deepEqual(calls.counts, ["nodebb_knowledge"]);
        assert.deepEqual(
            calls.scrolls.map(x => x.offset),
            [null, "cursor-1"]
        );
        assert.ok(calls.scrolls.every(
            x => x.limit === 128 &&
                x.options.collection === "nodebb_knowledge"
        ));
        assert.deepEqual(
            calls.updates.map(x => [x.pid, x.pointId]),
            [[10, "p1"], [11, "p2"]]
        );
        assert.equal(calls.released, 1);
        assert.equal(getOwner(), null);
    });

    it("continues pagination when a page is empty but has a next cursor", async () => {
        const { Metadata, calls } = load({
            countPosts: async () => 1,
            pages: [
                {
                    points: [],
                    next_page_offset: "cursor-1"
                },
                {
                    points: [{ id: "p1", payload: { pid: 10 } }],
                    next_page_offset: null
                }
            ]
        });

        Metadata.start();
        const status = await completed(Metadata);

        assert.equal(status.status, "completed");
        assert.equal(status.total, 1);
        assert.equal(status.processed, 1);
        assert.equal(status.updated, 1);
        assert.equal(calls.scrolls.length, 2);
        assert.deepEqual(
            calls.scrolls.map(page => page.offset),
            [null, "cursor-1"]
        );
        assert.equal(calls.released, 1);
    });

    it("continues after skipped, invalid, and failed points", async () => {
        const { Metadata, calls } = load({
            countPosts: async () => 4,
            pages: [{
                points: [
                    { id: "p1", payload: { pid: 1 } },
                    { id: "p2", payload: { pid: 2 } },
                    { id: "p3", payload: {} },
                    { id: "p4", payload: { pid: 4 } }
                ],
                next_page_offset: null
            }],
            updatePostMetadata: async pid => {
                if (pid === 1) {
                    return { updated: false, skipped: true };
                }
                if (pid === 2) {
                    throw new Error("Qdrant write failed");
                }
                return { updated: true, skipped: false };
            }
        });

        Metadata.start();
        const status = await completed(Metadata);

        assert.equal(status.status, "completed_with_errors");
        assert.equal(status.total, 4);
        assert.equal(status.processed, 4);
        assert.equal(status.updated, 1);
        assert.equal(status.skipped, 2);
        assert.equal(status.failed, 1);
        assert.equal(status.errors.length, 2);
        assert.equal(status.errors[0].pid, 2);
        assert.match(status.errors[0].message, /Qdrant write failed/);
        assert.equal(status.errors[1].pid, null);
        assert.deepEqual(calls.updates.map(x => x.pid), [1, 2, 4]);
        assert.equal(calls.released, 1);
    });

    it("fails explicitly when the active collection does not exist", async () => {
        const { Metadata, calls, getOwner } = load({
            countPosts: async () => null
        });

        Metadata.start();
        const status = await completed(Metadata);

        assert.equal(status.status, "failed");
        assert.match(
            status.lastError,
            /collection does not exist: nodebb_knowledge/
        );
        assert.equal(calls.scrolls.length, 0);
        assert.equal(calls.updates.length, 0);
        assert.equal(calls.released, 1);
        assert.equal(getOwner(), null);
    });

    it("fails rather than looping when Qdrant repeats a cursor", async () => {
        const { Metadata, calls } = load({
            pages: [
                {
                    points: [{ id: "p1", payload: { pid: 1 } }],
                    next_page_offset: "cursor-1"
                },
                {
                    points: [{ id: "p2", payload: { pid: 2 } }],
                    next_page_offset: "cursor-1"
                }
            ]
        });

        Metadata.start();
        const status = await completed(Metadata);

        assert.equal(status.status, "failed");
        assert.match(status.lastError, /pagination cursor did not advance/);
        assert.equal(calls.scrolls.length, 2);
        assert.equal(calls.updates.length, 2);
        assert.equal(calls.released, 1);
    });

    it("rejects a second start while metadata refresh is running", async () => {
        let releaseScroll;
        let notifyStarted;

        const blocked = new Promise(resolve => {
            releaseScroll = resolve;
        });
        const started = new Promise(resolve => {
            notifyStarted = resolve;
        });

        const { Metadata, calls } = load({
            scrollPosts: async () => {
                notifyStarted();
                await blocked;
                return { points: [], next_page_offset: null };
            }
        });

        Metadata.start();
        await started;

        assert.throws(
            () => Metadata.start(),
            /already running/
        );

        releaseScroll();
        const status = await completed(Metadata);

        assert.equal(status.status, "completed");
        assert.equal(calls.acquired.length, 1);
        assert.equal(calls.released, 1);
    });

    it("does not start while another global operation owns the lock", () => {
        const { Metadata } = load({ lockOwner: "bootstrap" });

        assert.throws(
            () => Metadata.start(),
            /bootstrap operation is already running/
        );
        assert.equal(Metadata.getStatus().status, "idle");
    });
});
