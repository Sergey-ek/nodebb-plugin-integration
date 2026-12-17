"use strict";

const Routes = require("./src/routes");
const Events = require("./src/events");
const Config = require("./src/config");
const MCPManager = require("./src/mcp/manager");
const OAuthStorage = require("./src/oauth/storage/runtime");

const Plugin = {};

function registerSocketHandlers() {
    if (typeof nodebb === "undefined" || !nodebb ||
        typeof nodebb.require !== "function") {
        throw new Error("Cannot access the NodeBB module loader");
    }

    const SocketPlugins = nodebb.require("./src/socket.io/plugins");
    const SocketAdmin = nodebb.require("./src/socket.io/admin");

    SocketPlugins.integration = SocketPlugins.integration || {};

    SocketPlugins.integration.save = async function (socket, data) {
        await SocketAdmin.before(socket, "admin.settings.set");

        await Config.set(data);

        MCPManager.refresh().catch((error) => {
            console.error(
                "[NodeBB Integration] MCP configuration refresh failed:",
                error.message
            );
        });

        return Config.adminInfo();
    };

    SocketPlugins.integration.regenerateBearerToken = async function (socket) {
        await SocketAdmin.before(socket, "admin.settings.set");

        const result = await Config.regenerateBearerToken();

        MCPManager.refresh().catch((error) => {
            console.error(
                "[NodeBB Integration] MCP configuration refresh failed:",
                error.message
            );
        });

        return result;
    };

    SocketPlugins.integration.regenerateAiApiToken = async function (socket) {
        await SocketAdmin.before(socket, "admin.settings.set");
        return Config.regenerateAiApiToken();
    };

    SocketPlugins.integration.listLlmModels = async function (socket, data = {}) {
        await SocketAdmin.before(socket, "admin.settings.set");

        const AI = require("./src/ai");
        const options = {
            baseURL: data.baseURL,
            timeout: data.timeout
        };

        if (typeof data.apiKey === "string" && data.apiKey.trim()) {
            options.apiKey = data.apiKey;
        }

        return AI.LLM.listModels(options);
    };

    SocketPlugins.integration.listEmbeddingModels = async function (socket, data = {}) {
        await SocketAdmin.before(socket, "admin.settings.set");

        const AI = require("./src/ai");
        const options = {
            baseURL: data.baseURL,
            timeout: data.timeout
        };

        if (typeof data.apiKey === "string" && data.apiKey.trim()) {
            options.apiKey = data.apiKey;
        }

        return AI.Embeddings.listModels(options);
    };

    SocketPlugins.integration.testEmbeddingModel = async function (socket, data = {}) {
        await SocketAdmin.before(socket, "admin.settings.set");

        const AI = require("./src/ai");
        const options = {
            baseURL: data.baseURL,
            timeout: data.timeout,
            model: data.model,
            dimensions: data.dimensions,
            sendDimensions: data.sendDimensions
        };

        if (typeof data.apiKey === "string" && data.apiKey.trim()) {
            options.apiKey = data.apiKey;
        }

        return AI.Embeddings.testModel(options);
    };

    SocketPlugins.integration.startFullReindex = async function (socket) {
        await SocketAdmin.before(socket, "admin.settings.set");

        const Reindex = require("./src/ai/reindex");
        return Reindex.start();
    };

    SocketPlugins.integration.getFullReindexStatus = async function (socket) {
        await SocketAdmin.before(socket, "admin.settings.set");

        const Reindex = require("./src/ai/reindex");
        return Reindex.getStatus();
    };

    SocketPlugins.integration.startSinglePostIndex = async function (socket, data = {}) {
        await SocketAdmin.before(socket, "admin.settings.set");

        const SinglePost = require("./src/ai/single-post");
        const settings = await Config.get();

        return SinglePost.start({
            pid: data.pid,
            timeout: settings.embeddingTimeout
        });
    };

    SocketPlugins.integration.getSinglePostIndexStatus = async function (socket) {
        await SocketAdmin.before(socket, "admin.settings.set");

        const SinglePost = require("./src/ai/single-post");
        return SinglePost.getStatus();
    };

    SocketPlugins.integration.startEmbeddingBootstrap = async function (socket) {
        await SocketAdmin.before(socket, "admin.settings.set");

        const Bootstrap = require("./src/ai/bootstrap");
        return Bootstrap.start();
    };

    SocketPlugins.integration.getEmbeddingBootstrapStatus = async function (socket) {
        await SocketAdmin.before(socket, "admin.settings.set");

        const Bootstrap = require("./src/ai/bootstrap");
        return Bootstrap.getStatus();
    };

    SocketPlugins.integration.startMetadataRefresh = async function (socket) {
        await SocketAdmin.before(socket, "admin.settings.set");

        const MetadataRefresh = require("./src/ai/metadata-refresh");
        return MetadataRefresh.start();
    };

    SocketPlugins.integration.getMetadataRefreshStatus = async function (socket) {
        await SocketAdmin.before(socket, "admin.settings.set");

        const MetadataRefresh = require("./src/ai/metadata-refresh");
        return MetadataRefresh.getStatus();
    };

    SocketPlugins.integration.startEmbeddingMigration = async function (socket, data = {}) {
        await SocketAdmin.before(socket, "admin.settings.set");

        if (!data || typeof data !== "object" || Array.isArray(data)) {
            throw new TypeError("Migration data must be an object");
        }

        const Migration = require("./src/ai/migration");

        return Migration.start({
            dimensions: data.dimensions
        });
    };

    SocketPlugins.integration.getEmbeddingMigrationStatus = async function (socket) {
        await SocketAdmin.before(socket, "admin.settings.set");

        const Migration = require("./src/ai/migration");
        return Migration.getStatus();
    };

    SocketPlugins.integration.getEmbeddingMigrationInfo = async function (socket) {
        await SocketAdmin.before(socket, "admin.settings.set");

        const Migration = require("./src/ai/migration");
        return Migration.getInfo();
    };
}

Plugin.init = async function (params = {}) {
    console.log("[NodeBB Integration] initializing");

    const { router, middleware } = params;

    registerSocketHandlers();

    if (router) {
        Routes.init(router, middleware);
    }

    await Events.init();

    OAuthStorage.init();

    MCPManager.init();

    console.log("[NodeBB Integration] ready");
};

Plugin.onPostSave = async function (data) {
    return Events.postSave(data);
};

Plugin.onPostEdit = async function (data) {
    return Events.postEdit(data);
};

Plugin.onPostDelete = async function (data) {
    return Events.postDelete(data);
};

Plugin.onPostRestore = async function (data) {
    return Events.postRestore(data);
};

Plugin.onPostsPurge = async function (data) {
    return Events.postsPurge(data);
};

Plugin.onTopicDelete = async function (data) {
    return Events.topicDelete(data);
};

Plugin.onTopicRestore = async function (data) {
    return Events.topicRestore(data);
};

Plugin.topicMove = async function (data) {
    return Events.topicMove(data);
};


Plugin.addProfileItem = async function (data) {

    data.links.push({
        id: "integration",
        route: "integration",
        icon: "fa-plug",
        name: "[[integration:menu-connected-apps]]",
        visibility: {
            self: true,
            other: false,
            moderator: false,
            globalMod: false,
            admin: false,
            canViewInfo: false
        }
    });

    return data;
};

Plugin.addAdminNavigation = async function (header) {
    header.plugins.push({
        route: "/plugins/integration",
        icon: "fa-robot",
        name: "[[integration:menu-admin-title]]"
    });

    return header;
};

module.exports = Plugin;
