"use strict";

const OpenAI = require("openai");
const Config = require("../../config");

let client = null;
let clientFingerprint = null;

function fingerprint(settings) {
    return JSON.stringify([
        settings.embeddingBaseUrl,
        settings.embeddingApiKey,
        settings.embeddingTimeout
    ]);
}

async function getClient() {
    const settings = await Config.get();

    if (!settings.embeddingBaseUrl) {
        throw new Error("Embeddings Base URL is not configured");
    }

    const key = fingerprint(settings);

    if (client && clientFingerprint === key) {
        return { client, settings };
    }

    client = new OpenAI({
        apiKey: settings.embeddingApiKey || "not-needed",
        baseURL: settings.embeddingBaseUrl,
        timeout: settings.embeddingTimeout,
        maxRetries: 2
    });

    clientFingerprint = key;

    return { client, settings };
}

async function createEmbedding(input) {
    if (typeof input !== "string" || !input.trim()) {
        throw new TypeError("Embedding input must be a non-empty string");
    }

    const { client, settings } = await getClient();

    const model = settings.embeddingModel;
    const dimensions = settings.embeddingDimensions;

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

    if (settings.embeddingSendDimensions !== false) {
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

module.exports = { createEmbedding };
