"use strict";

const OpenAI = require("openai");
const { Agent, fetch: undiciFetch } = require("undici");
const Validation = require("../config/validation");

const MAX_API_KEY_LENGTH = 4096;
const TEST_INPUT = "NodeBB Integration embeddings connection test";

// Reuse agents for clients sharing the same configured timeout.
const agents = new Map();

function getAgent(timeout) {
    if (!agents.has(timeout)) {
        agents.set(timeout, new Agent({
            headersTimeout: timeout,
            bodyTimeout: timeout
        }));
    }

    return agents.get(timeout);
}

function normalizeConnection(options = {}) {
    const baseURL = Validation.validateHttpUrl(
        options.baseURL,
        "API Base URL"
    );

    const apiKey = options.apiKey === undefined
        ? ""
        : options.apiKey;

    if (
        typeof apiKey !== "string" ||
        apiKey.length > MAX_API_KEY_LENGTH ||
        /[\r\n]/.test(apiKey)
    ) {
        throw new Error("Invalid API key");
    }

    return {
        baseURL,
        apiKey: apiKey.trim(),
        timeout: Validation.validateEmbeddingTimeout(options.timeout)
    };
}

function createClient(options = {}) {
    const connection = normalizeConnection(options);
    const agent = getAgent(connection.timeout);

    return new OpenAI({
        apiKey: connection.apiKey || "not-needed",
        baseURL: connection.baseURL,
        timeout: connection.timeout,
        maxRetries: 0,
        fetch: (url, init = {}) => undiciFetch(url, {
            ...init,
            dispatcher: agent
        })
    });
}

function sanitizeError(error, secrets = []) {
    let message = error && typeof error.message === "string"
        ? error.message
        : "Unknown API error";

    for (const secret of secrets) {
        if (typeof secret === "string" && secret.length > 0) {
            message = message.split(secret).join("[REDACTED]");
        }
    }

    return message
        .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
        .slice(0, 1000);
}

async function listModels(options = {}) {
    const connection = normalizeConnection(options);
    const client = createClient(connection);

    try {
        return await client.models.list();
    } catch (error) {
        throw new Error(
            `Could not retrieve API models: ${sanitizeError(
                error,
                [connection.apiKey]
            )}`
        );
    }
}

async function testEmbedding(options = {}) {
    const connection = normalizeConnection(options);
    const model = typeof options.model === "string"
        ? options.model.trim()
        : "";

    if (!model) {
        throw new Error("Embeddings model is not configured");
    }

    if (model.length > 256) {
        throw new Error("Invalid Embeddings model name");
    }

    const expectedDimensions = Validation.validateEmbeddingDimensions(
        options.dimensions
    );

    const client = createClient(connection);
    const params = {
        model,
        input: TEST_INPUT,
        encoding_format: "float"
    };

    if (options.sendDimensions !== false) {
        params.dimensions = expectedDimensions;
    }

    let response;

    try {
        response = await client.embeddings.create(params);
    } catch (error) {
        throw new Error(
            `Embeddings API request failed: ${sanitizeError(
                error,
                [connection.apiKey]
            )}`
        );
    }

    const vector = response?.data?.[0]?.embedding;

    if (!Array.isArray(vector) || vector.length === 0) {
        throw new Error("Embeddings API returned an empty or invalid vector");
    }

    if (!vector.every(Number.isFinite)) {
        throw new Error("Embeddings API returned non-finite vector values");
    }

    if (vector.length !== expectedDimensions) {
        throw new Error(
            `Embedding dimension mismatch: configured ${expectedDimensions}, received ${vector.length}`
        );
    }

    return {
        model,
        dimensions: vector.length,
        expectedDimensions,
        matchesExpectedDimensions: true
    };
}

module.exports = {
    createClient,
    listModels,
    testEmbedding,
    sanitizeError
};
