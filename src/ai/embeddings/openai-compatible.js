"use strict";

const OpenAICompatible = require("../openai-compatible");
const Config = require("../../config");

let client = null;
let clientFingerprint = null;

function fingerprint(settings, timeout) {
    return JSON.stringify([
        settings.embeddingBaseUrl,
        settings.embeddingApiKey,
        timeout
    ]);
}

async function getClient(timeoutOverride) {
    const settings = await Config.get();
    const timeout = timeoutOverride ?? settings.embeddingTimeout;

    if (!settings.embeddingBaseUrl) {
        throw new Error("Embeddings Base URL is not configured");
    }

    const key = fingerprint(settings, timeout);

    if (client && clientFingerprint === key) {
        return { client, settings };
    }

    client = OpenAICompatible.createClient({
        baseURL: settings.embeddingBaseUrl,
        apiKey: settings.embeddingApiKey,
        timeout
    });

    clientFingerprint = key;

    return { client, settings };
}

async function createEmbedding(input, options = {}) {
    if (typeof input !== "string" || !input.trim()) {
        throw new TypeError("Embedding input must be a non-empty string");
    }

    if (!options || typeof options !== "object" || Array.isArray(options)) {
        throw new TypeError("Embedding options must be an object");
    }

    const { client, settings } = await getClient(options.timeout);

    const model = options.model ?? settings.embeddingModel;
    const dimensions = options.dimensions ?? settings.embeddingDimensions;
    const sendDimensions = options.sendDimensions ??
        settings.embeddingSendDimensions;

    if (!model) {
        throw new Error("Embeddings model is not configured");
    }

    if (!Number.isSafeInteger(dimensions) || dimensions < 1) {
        throw new Error("Embeddings dimensions must be a positive integer");
    }

    const params = {
        model,
        input: input.trim(),
        encoding_format: "float"
    };

    if (sendDimensions !== false) {
        params.dimensions = dimensions;
    }

    const response = await client.embeddings.create(params);
    const embedding = response?.data?.[0]?.embedding;

    if (!Array.isArray(embedding)) {
        throw new Error("Embeddings provider returned an invalid embedding");
    }

    if (embedding.length !== dimensions) {
        throw new Error(
            `Embedding dimension mismatch: expected ${dimensions}, received ${embedding.length}`
        );
    }

    if (!embedding.every(Number.isFinite)) {
        throw new Error("Embeddings provider returned non-finite values");
    }

    return embedding;
}

async function listModels(options = {}) {
    const settings = await Config.get();

    return OpenAICompatible.listModels({
        baseURL: options.baseURL ?? settings.embeddingBaseUrl,
        apiKey: options.apiKey ?? settings.embeddingApiKey,
        timeout: options.timeout ?? settings.embeddingTimeout
    });
}

async function testModel(options = {}) {
    const settings = await Config.get();

    return OpenAICompatible.testEmbedding({
        baseURL: options.baseURL ?? settings.embeddingBaseUrl,
        apiKey: options.apiKey ?? settings.embeddingApiKey,
        timeout: options.timeout ?? settings.embeddingTimeout,
        model: options.model ?? settings.embeddingModel,
        dimensions: options.dimensions ?? settings.embeddingDimensions,
        sendDimensions: options.sendDimensions ?? settings.embeddingSendDimensions
    });
}

module.exports = {
    createEmbedding,
    listModels,
    testModel
};
