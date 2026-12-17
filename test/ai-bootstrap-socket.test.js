"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();

function loadPlugin(options = {}) {
    const socketPlugins = { integration: {} };
    const calls = [];
    const status = { status: "running", phase: "indexing" };

    const SocketAdmin = {
        before: async (socket, permission) => {
            calls.push({ type: "permission", socket, permission });

            if (options.deny) {
                throw new Error("Forbidden");
            }
        }
    };

    const Bootstrap = {
        start: () => {
            calls.push({ type: "start" });
            return status;
        },
        getStatus: () => {
            calls.push({ type: "status" });
            return status;
        }
    };

    const previousNodebb = global.nodebb;
    global.nodebb = {
        require(name) {
            if (name === "./src/socket.io/plugins") {
                return socketPlugins;
            }
            if (name === "./src/socket.io/admin") {
                return SocketAdmin;
            }
            throw new Error(`Unexpected NodeBB module: ${name}`);
        }
    };

    const Plugin = proxyquire("../library", {
        "./src/routes": { init() {} },
        "./src/events": { init: async () => {} },
        "./src/config": {},
        "./src/mcp/manager": { init() {}, refresh: async () => {} },
        "./src/oauth/storage/runtime": { init() {} },
        "./src/ai/bootstrap": Bootstrap
    });

    return {
        Plugin,
        socketPlugins,
        calls,
        status,
        restore() {
            if (previousNodebb === undefined) {
                delete global.nodebb;
            } else {
                global.nodebb = previousNodebb;
            }
        }
    };
}

describe("Embedding bootstrap socket handlers", () => {
    it("registers and starts bootstrap after admin authorization", async () => {
        const ctx = loadPlugin();

        try {
            await ctx.Plugin.init();

            const handler = ctx.socketPlugins.integration.startEmbeddingBootstrap;
            assert.equal(typeof handler, "function");

            const socket = {};
            const result = await handler(socket);

            assert.equal(result, ctx.status);
            assert.deepEqual(ctx.calls, [
                {
                    type: "permission",
                    socket,
                    permission: "admin.settings.set"
                },
                { type: "start" }
            ]);
        } finally {
            ctx.restore();
        }
    });

    it("returns bootstrap status after admin authorization", async () => {
        const ctx = loadPlugin();

        try {
            await ctx.Plugin.init();

            const handler = ctx.socketPlugins.integration.getEmbeddingBootstrapStatus;
            assert.equal(typeof handler, "function");

            const socket = {};
            const result = await handler(socket);

            assert.equal(result, ctx.status);
            assert.deepEqual(ctx.calls, [
                {
                    type: "permission",
                    socket,
                    permission: "admin.settings.set"
                },
                { type: "status" }
            ]);
        } finally {
            ctx.restore();
        }
    });

    it("does not start bootstrap when admin authorization fails", async () => {
        const ctx = loadPlugin({ deny: true });

        try {
            await ctx.Plugin.init();

            await assert.rejects(
                ctx.socketPlugins.integration.startEmbeddingBootstrap({}),
                /Forbidden/
            );

            assert.equal(
                ctx.calls.some(call => call.type === "start"),
                false
            );
        } finally {
            ctx.restore();
        }
    });
});
