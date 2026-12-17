"use strict";

const net = require("net");

function normalizeBoolean(value) {
    return value === true ||
        value === "true" ||
        value === "on" ||
        value === 1;
}

function normalizeCategories(value) {
    if (!Array.isArray(value)) {
        return [];
    }

    return [...new Set(
        value
            .map(Number)
            .filter(item => Number.isSafeInteger(item) && item > 0)
    )];
}

function validateHttpUrl(value, label) {
    if (typeof value !== "string" || !value.trim()) {
        throw new Error(`${label} is required`);
    }

    let parsed;

    try {
        parsed = new URL(value.trim());
    } catch {
        throw new Error(`Invalid ${label}`);
    }

    if (
        !["http:", "https:"].includes(parsed.protocol) ||
        !parsed.hostname ||
        parsed.username ||
        parsed.password ||
        parsed.search ||
        parsed.hash
    ) {
        throw new Error(`${label} must be a valid HTTP or HTTPS URL`);
    }

    return parsed.toString().replace(/\/+$/, "");
}

function validateQdrantUrl(value) {
    return validateHttpUrl(value, "Qdrant URL");
}

function validateNodebbUrl(value) {
    return validateHttpUrl(value, "NodeBB API URL");
}

function validateLlmTimeout(value) {
    const timeout = Number(value);

    if (!Number.isSafeInteger(timeout) || timeout < 1000 || timeout > 600000) {
        throw new Error("LLM timeout must be between 1000 and 600000 milliseconds");
    }

    return timeout;
}

function validateEmbeddingTimeout(value) {
    const timeout = Number(value);

    if (!Number.isSafeInteger(timeout) || timeout < 1000 || timeout > 3600000) {
        throw new Error("Embeddings timeout must be between 1000 and 3600000 milliseconds");
    }

    return timeout;
}

function validateEmbeddingDimensions(value) {
    const dimensions = Number(value);

    if (!Number.isSafeInteger(dimensions) || dimensions < 1) {
        throw new Error(
            "Embeddings dimensions must be a positive safe integer"
        );
    }

    return dimensions;
}

function validateBootstrapRetries(value) {
    const retries = Number(value);
    if (!Number.isSafeInteger(retries) || retries < 0 || retries > 5) {
        throw new Error("Bootstrap retries must be between 0 and 5");
    }
    return retries;
}

function validateAiApiToken(value) {
    if (typeof value !== "string" || /[\\r\\n\\s]/.test(value)) {
        throw new Error("Invalid AI API Token");
    }

    if (value && !/^[a-f0-9]{64}$/.test(value)) {
        throw new Error("AI API Token must be a 64-character hexadecimal token");
    }

    return value;
}

function validateMcpHost(value) {
    if (typeof value !== "string" || !value.trim()) {
        throw new Error("MCP bind address is required");
    }

    const host = value.trim();

    if (host.length > 253 || /[\s/\\?#@]/.test(host)) {
        throw new Error("Invalid MCP bind address");
    }

    if (net.isIP(host)) {
        return host;
    }

    const labels = host.split(".");

    const validHostname = labels.every((label) => {
        if (
            label.length < 1 ||
            label.length > 63 ||
            !/[a-zA-Z0-9]/.test(label[0]) ||
            !/[a-zA-Z0-9]/.test(label[label.length - 1])
        ) {
            return false;
        }

        return [...label].every((char) => (
            (char >= "a" && char <= "z") ||
            (char >= "A" && char <= "Z") ||
            (char >= "0" && char <= "9") ||
            char === "-"
        ));
    });

    if (!validHostname) {
        throw new Error("Invalid MCP bind address");
    }

    return host;
}

function validatePort(value) {
    const port = Number(value);

    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
        throw new Error("MCP port must be between 1 and 65535");
    }

    return port;
}

function validateServiceUid(value) {
    const uid = Number(value);

    if (!Number.isSafeInteger(uid) || uid < 1) {
        throw new Error("MCP service UID must be a positive NodeBB user ID");
    }

    return uid;
}

function validateBearerToken(value) {
    if (typeof value !== "string" || /[\r\n]/.test(value)) {
        throw new Error("Invalid MCP Bearer Token");
    }

    const token = value.trim();

    if (/\s/.test(token)) {
        throw new Error("MCP Bearer Token must not contain whitespace");
    }

    if (token && token.length < 32) {
        throw new Error("MCP Bearer Token must contain at least 32 characters");
    }

    if (token.length > 512) {
        throw new Error("Invalid MCP Bearer Token");
    }

    return token;
}

function validateAuthMode(value) {
    if (value !== "oauth" && value !== "legacy") {
        throw new Error("MCP auth mode must be oauth or legacy");
    }

    return value;
}

function normalize(values = {}, defaults) {
    const result = {
        ...defaults,
        ...values
    };

    try {
        result.authMode = validateAuthMode(result.authMode);
    } catch {
        result.authMode = defaults.authMode;
    }

    // Independent LLM configuration.
    try {
        result.llmBaseUrl = validateHttpUrl(
            result.llmBaseUrl,
            "LLM Base URL"
        );
    } catch {
        result.llmBaseUrl = defaults.llmBaseUrl;
    }

    result.llmApiKey =
        typeof result.llmApiKey === "string" ? result.llmApiKey.trim() : "";

    result.llmModel =
        typeof result.llmModel === "string" ? result.llmModel.trim() : "";

    try {
        result.llmTimeout = validateLlmTimeout(result.llmTimeout);
    } catch {
        result.llmTimeout = defaults.llmTimeout;
    }

    // Independent embeddings configuration.
    try {
        result.embeddingBaseUrl = validateHttpUrl(
            result.embeddingBaseUrl,
            "Embeddings Base URL"
        );
    } catch {
        result.embeddingBaseUrl = defaults.embeddingBaseUrl;
    }

    result.embeddingApiKey =
        typeof result.embeddingApiKey === "string"
            ? result.embeddingApiKey.trim()
            : "";

    result.embeddingModel =
        typeof result.embeddingModel === "string"
            ? result.embeddingModel.trim()
            : "";

    try {
        result.embeddingDimensions = validateEmbeddingDimensions(
            result.embeddingDimensions
        );
    } catch {
        result.embeddingDimensions = defaults.embeddingDimensions;
    }

    // The target dimensions are independent from the active collection.
    // On existing installations, inherit the active value when unset.
    try {
        result.embeddingTargetDimensions = validateEmbeddingDimensions(
            Object.prototype.hasOwnProperty.call(values, "embeddingTargetDimensions")
                ? values.embeddingTargetDimensions
                : result.embeddingDimensions
        );
    } catch {
        result.embeddingTargetDimensions = result.embeddingDimensions;
    }

    try {
        result.bootstrapMaxRetries = validateBootstrapRetries(
            result.bootstrapMaxRetries
        );
    } catch {
        result.bootstrapMaxRetries = defaults.bootstrapMaxRetries;
    }

    result.embeddingSendDimensions =
        Object.prototype.hasOwnProperty.call(result, "embeddingSendDimensions")
            ? normalizeBoolean(result.embeddingSendDimensions)
            : defaults.embeddingSendDimensions;

    try {
        result.embeddingTimeout = validateEmbeddingTimeout(result.embeddingTimeout);
    } catch {
        result.embeddingTimeout = defaults.embeddingTimeout;
    }

    try {
        result.aiApiToken = validateAiApiToken(result.aiApiToken || "");
    } catch {
        result.aiApiToken = "";
    }

    try {
        result.qdrantUrl = validateQdrantUrl(result.qdrantUrl);
    } catch {
        result.qdrantUrl = defaults.qdrantUrl;
    }

    result.collection =
        typeof result.collection === "string" &&
        /^[a-zA-Z0-9_-]+$/.test(result.collection.trim())
            ? result.collection.trim()
            : defaults.collection;

    result.excludedCategories =
        normalizeCategories(result.excludedCategories);

    result.mcpEnabled = normalizeBoolean(result.mcpEnabled);

    try {
        result.mcpHost = validateMcpHost(result.mcpHost);
    } catch {
        result.mcpHost = defaults.mcpHost;
    }

    try {
        result.mcpPort = validatePort(result.mcpPort);
    } catch {
        result.mcpPort = defaults.mcpPort;
    }

    try {
        result.mcpNodebbUrl = validateNodebbUrl(result.mcpNodebbUrl);
    } catch {
        result.mcpNodebbUrl = defaults.mcpNodebbUrl;
    }

    try {
        result.mcpServiceUid = validateServiceUid(result.mcpServiceUid);
    } catch {
        result.mcpServiceUid = 0;
    }

    try {
        result.mcpBearerToken = validateBearerToken(result.mcpBearerToken);
    } catch {
        result.mcpBearerToken = "";
    }

    result.internalApiToken =
        typeof result.internalApiToken === "string"
            ? result.internalApiToken
            : "";

    // Do not expose obsolete settings even if they exist in stored data.
    delete result.aiProvider;
    delete result.openaiApiKey;
    delete result.openaiModel;
    delete result.embeddingSize;

    return result;
}

module.exports = {
    normalizeBoolean,
    normalizeCategories,
    validateHttpUrl,
    validateQdrantUrl,
    validateNodebbUrl,
    validateLlmTimeout,
    validateEmbeddingTimeout,
    validateEmbeddingDimensions,
    validateBootstrapRetries,
    validateAiApiToken,
    validateAuthMode,
    validateMcpHost,
    validatePort,
    validateServiceUid,
    validateBearerToken,
    normalize
};
