"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();

function loadPlugin() {
    const calls = [];
    const Events = {
        topicMove: async data => {
            calls.push(data);
            return data;
        }
    };

    const Plugin = proxyquire("../library", {
        "./src/routes": { init() {} },
        "./src/events": Events,
        "./src/config": {},
        "./src/mcp/manager": { init() {}, refresh: async () => {} },
        "./src/oauth/storage/runtime": { init() {} }
    });

    return { Plugin, calls };
}

describe("NodeBB plugin hook registration", () => {
    const manifest = JSON.parse(
        fs.readFileSync(path.join(__dirname, "../plugin.json"), "utf8")
    );
    const hooks = manifest.hooks;
    const { Plugin, calls } = loadPlugin();

    it("declares a hooks array in plugin.json", () => {
        assert.ok(Array.isArray(hooks));
        assert.ok(hooks.length > 0);
    });

    for (const entry of hooks || []) {
        if (!entry || typeof entry.method !== "string") {
            continue;
        }

        it(`exports ${entry.method} for ${entry.hook}`, () => {
            assert.equal(
                typeof Plugin[entry.method],
                "function",
                `Missing handler: ${entry.hook} -> ${entry.method}`
            );
        });
    }

    it("forwards topic.move to Events.topicMove", async () => {
        const data = { tid: 123, cid: 7 };
        const result = await Plugin.topicMove(data);

        assert.equal(result, data);
        assert.deepEqual(calls, [data]);
    });
});
