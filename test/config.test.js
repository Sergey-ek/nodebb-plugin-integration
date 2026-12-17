"use strict";

const assert = require("assert");

let storedSettings = null;
let settingsSetCalls = 0;
let overrideReadback = null;

const fakeMeta = {
    settings: {
        async get(key) {
            assert.strictEqual(key, "nodebb-plugin-integration");
            return overrideReadback
                ? overrideReadback(storedSettings)
                : storedSettings;
        },

        async set(key, value) {
            assert.strictEqual(key, "nodebb-plugin-integration");
            settingsSetCalls += 1;

            // Persist settings before simulating NodeBB Settings.set()
            // mutating its input object when handling numeric arrays.
            storedSettings = JSON.parse(JSON.stringify(value));

            for (const [setting, settingValue] of Object.entries(value)) {
                if (
                    Array.isArray(settingValue) &&
                    typeof settingValue[0] !== "string"
                ) {
                    delete value[setting];
                }
            }
        }
    }
};

global.nodebb = {
    require(modulePath) {
        assert.strictEqual(modulePath, "./src/meta");
        return fakeMeta;
    }
};

const Config = require("../src/config");

describe("Configuration module", function () {
    beforeEach(function () {
        storedSettings = null;
        settingsSetCalls = 0;
        overrideReadback = null;
    });

    describe("installation and auth mode migration", function () {
        it("uses OAuth and generates secrets on a new installation", async function () {
            const settings = await Config.get();

            assert.strictEqual(settings.authMode, "oauth");
            assert.match(settings.mcpBearerToken, /^[A-Za-z0-9_-]{43}$/);
            assert.match(settings.internalApiToken, /^[a-f0-9]{96}$/);

            assert.strictEqual(storedSettings.authMode, "oauth");
            assert.strictEqual(
                storedSettings.mcpBearerToken,
                settings.mcpBearerToken
            );
            assert.strictEqual(
                storedSettings.internalApiToken,
                settings.internalApiToken
            );
        });

        it("preserves a valid old Bearer token and migrates to Legacy", async function () {
            const oldToken = "a".repeat(32);

            storedSettings = {
                mcpBearerToken: oldToken
            };

            const settings = await Config.get();

            assert.strictEqual(settings.authMode, "legacy");
            assert.strictEqual(settings.mcpBearerToken, oldToken);
            assert.strictEqual(storedSettings.authMode, "legacy");
            assert.strictEqual(storedSettings.mcpBearerToken, oldToken);
        });

        it("uses OAuth when an old Bearer token is invalid", async function () {
            storedSettings = {
                mcpBearerToken: "too-short"
            };

            const settings = await Config.get();

            assert.strictEqual(settings.authMode, "oauth");
            assert.notStrictEqual(settings.mcpBearerToken, "too-short");
            assert.match(settings.mcpBearerToken, /^[A-Za-z0-9_-]{43}$/);
            assert.strictEqual(storedSettings.authMode, "oauth");
        });

        it("keeps migration idempotent and preserves the internal API token", async function () {
            const oldToken = "f".repeat(32);
            const internalToken = "a".repeat(96);

            storedSettings = {
                mcpBearerToken: oldToken,
                internalApiToken: internalToken
            };

            const first = await Config.get();
            const second = await Config.get();

            assert.strictEqual(first.authMode, "legacy");
            assert.strictEqual(second.authMode, "legacy");
            assert.strictEqual(second.mcpBearerToken, oldToken);
            assert.strictEqual(second.internalApiToken, internalToken);
            assert.strictEqual(storedSettings.authMode, "legacy");
            assert.strictEqual(storedSettings.internalApiToken, internalToken);
        });

        it("preserves an explicitly configured OAuth mode", async function () {
            const oldToken = "b".repeat(32);

            storedSettings = {
                authMode: "oauth",
                mcpBearerToken: oldToken
            };

            const settings = await Config.get();

            assert.strictEqual(settings.authMode, "oauth");
            assert.strictEqual(settings.mcpBearerToken, oldToken);
            assert.strictEqual(storedSettings.authMode, "oauth");
        });

        it("preserves an explicitly configured Legacy mode", async function () {
            const oldToken = "c".repeat(32);

            storedSettings = {
                authMode: "legacy",
                mcpBearerToken: oldToken
            };

            const settings = await Config.get();

            assert.strictEqual(settings.authMode, "legacy");
            assert.strictEqual(settings.mcpBearerToken, oldToken);
        });
    });

    describe("excluded categories", function () {
        it("stores category IDs as strings and restores them as numbers", async function () {
            const saved = await Config.set({
                excludedCategories: ["7", "6", "1"]
            });

            assert.deepStrictEqual(saved.excludedCategories, [7, 6, 1]);
            assert.deepStrictEqual(storedSettings.excludedCategories, ["7", "6", "1"]);

            const reloaded = await Config.get();

            assert.deepStrictEqual(reloaded.excludedCategories, [7, 6, 1]);
        });
    });

    describe("admin information", function () {
        it("does not expose the Bearer token through info()", async function () {
            storedSettings = {
                authMode: "legacy",
                mcpBearerToken: "d".repeat(32)
            };

            const info = await Config.info();

            assert.strictEqual(
                Object.prototype.hasOwnProperty.call(info, "mcpBearerToken"),
                false
            );
            assert.strictEqual(info.mcpBearerTokenConfigured, true);
            assert.strictEqual(info.authMode, "legacy");
        });

        it("exposes the Bearer token through adminInfo()", async function () {
            const token = "e".repeat(32);

            storedSettings = {
                authMode: "legacy",
                mcpBearerToken: token
            };

            const info = await Config.adminInfo();

            assert.strictEqual(info.mcpBearerToken, token);
        });
    });

    describe("MCP enablement by authentication mode", function () {
        it("ignores the ACP service UID field in OAuth mode and preserves its saved value", async function () {
            await Config.set({
                authMode: "legacy",
                mcpServiceUid: 1
            });

            const settings = await Config.set({
                authMode: "oauth",
                mcpEnabled: true,
                mcpServiceUid: 0
            });

            assert.strictEqual(settings.authMode, "oauth");
            assert.strictEqual(settings.mcpEnabled, true);
            assert.strictEqual(settings.mcpServiceUid, 1);
        });

        it("allows enabling MCP in OAuth mode without a service UID", async function () {
            const settings = await Config.set({
                authMode: "oauth",
                mcpEnabled: true
            });

            assert.strictEqual(settings.authMode, "oauth");
            assert.strictEqual(settings.mcpEnabled, true);
            assert.strictEqual(settings.mcpServiceUid, 0);
        });

        it("requires a service UID when enabling MCP in Legacy mode", async function () {
            await Config.set({ authMode: "legacy" });

            await assert.rejects(
                Config.set({ mcpEnabled: true }),
                /Set MCP service UID before enabling legacy authentication/
            );

            const settings = await Config.set({
                mcpEnabled: true,
                mcpServiceUid: 1
            });

            assert.strictEqual(settings.authMode, "legacy");
            assert.strictEqual(settings.mcpEnabled, true);
            assert.strictEqual(settings.mcpServiceUid, 1);
        });
    });


    describe("embedding migration settings", function () {
        it("does not allow normal settings updates to change collection or dimensions", async function () {
            storedSettings = {
                collection: "existing_collection",
                embeddingDimensions: 768
            };

            const settings = await Config.set({
                collection: "client_selected_collection",
                embeddingDimensions: 3072
            });

            assert.strictEqual(settings.collection, "existing_collection");
            assert.strictEqual(settings.embeddingDimensions, 768);
            assert.strictEqual(storedSettings.collection, "existing_collection");
            assert.strictEqual(storedSettings.embeddingDimensions, 768);
        });

        it("commits collection and dimensions through the migration-only method", async function () {
            storedSettings = {
                collection: "existing_collection",
                embeddingDimensions: 768
            };

            const settings = await Config.commitEmbeddingMigration({
                collection: "migrated_collection",
                dimensions: 1024
            });

            assert.strictEqual(settings.collection, "migrated_collection");
            assert.strictEqual(settings.embeddingDimensions, 1024);
            assert.strictEqual(storedSettings.collection, "migrated_collection");
            assert.strictEqual(storedSettings.embeddingDimensions, 1024);
        });

        it("rejects invalid migration collection names", async function () {
            await assert.rejects(
                Config.commitEmbeddingMigration({
                    collection: "invalid collection",
                    dimensions: 1024
                }),
                /Invalid Qdrant collection name/
            );
        });

        it("rejects invalid migration dimensions", async function () {
            await assert.rejects(
                Config.commitEmbeddingMigration({
                    collection: "valid_collection",
                    dimensions: 0
                }),
                /Embeddings dimensions must be a positive safe integer/
            );
        });

        it("rejects a migration commit when saved settings do not persist", async function () {
            storedSettings = {
                authMode: "oauth",
                mcpBearerToken: "a".repeat(43),
                internalApiToken: "b".repeat(96),
                aiApiToken: "c".repeat(64),
                collection: "existing_collection",
                embeddingDimensions: 768
            };

            overrideReadback = async () => ({
                ...storedSettings,
                collection: "existing_collection",
                embeddingDimensions: 768
            });

            await assert.rejects(
                Config.commitEmbeddingMigration({
                    collection: "migrated_collection",
                    dimensions: 1024
                }),
                /Failed to verify active embedding configuration/
            );
        });

        it("does not rewrite settings only because obsolete keys are present", async function () {
            storedSettings = {
                authMode: "oauth",
                mcpBearerToken: "a".repeat(43),
                internalApiToken: "b".repeat(96),
                aiApiToken: "c".repeat(64),
                obsoleteSetting: "legacy-value"
            };

            const settings = await Config.get();

            assert.strictEqual(settings.authMode, "oauth");
            assert.strictEqual(settings.obsoleteSetting, "legacy-value");
            assert.strictEqual(storedSettings.obsoleteSetting, "legacy-value");
            assert.strictEqual(settingsSetCalls, 0);
        });
    });

    describe("auth mode updates", function () {
        it("allows switching between OAuth and Legacy", async function () {
            await Config.get();

            const legacy = await Config.set({ authMode: "legacy" });
            assert.strictEqual(legacy.authMode, "legacy");

            const oauth = await Config.set({ authMode: "oauth" });
            assert.strictEqual(oauth.authMode, "oauth");
        });

        it("rejects an unsupported auth mode", async function () {
            await Config.get();

            await assert.rejects(
                Config.set({ authMode: "bearer" }),
                /MCP auth mode must be oauth or legacy/
            );
        });
    });
});
