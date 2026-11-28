"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();

function loadEmbeddings(options = {}) {
    const calls = {
        clients: [],
        requests: []
    };

    const settings = {
        embeddingApiKey: "test-embedding-key",
        embeddingBaseUrl: "http://192.168.1.205:1235/v1",
        embeddingModel: "qwen-embedding-test",
        embeddingDimensions: 3,
        embeddingSendDimensions: true,
        embeddingTimeout: 45000
    };

    class FakeOpenAI {
        constructor(config) {
            calls.clients.push(config);

            this.embeddings = {
                create: async params => {
                    calls.requests.push(params);

                    if (options.create) {
                        return options.create(params);
                    }

                    return {
                        data: [{
                            embedding: Object.hasOwn(options, "embedding")
                                ? options.embedding
                                : [0.1, 0.2, 0.3]
                        }]
                    };
                }
            };
        }
    }

    const OpenAI = proxyquire("../src/ai/embeddings/openai-compatible", {
        "../openai-compatible": {
            createClient: config => new FakeOpenAI({
                ...config,
                apiKey: config.apiKey || "not-needed",
                maxRetries: 2
            }),
            listModels: async options => {
                const client = new FakeOpenAI(options);
                return client.models.list();
            },
            testEmbedding: async options => {
                const client = new FakeOpenAI(options);
                const response = await client.embeddings.create({
                    model: options.model,
                    input: "NodeBB Integration embeddings connection test",
                    encoding_format: "float",
                    ...(options.sendDimensions === false
                        ? {}
                        : { dimensions: options.dimensions })
                });
                const vector = response.data?.[0]?.embedding;
                return {
                    model: options.model,
                    dimensions: Array.isArray(vector) ? vector.length : 0,
                    expectedDimensions: options.dimensions,
                    matchesExpectedDimensions:
                        Array.isArray(vector) && vector.length === options.dimensions
                };
            }
        },
        "../../config": {
            get: async () => settings
        }
    });

    return { OpenAI, calls, settings };
}

describe("AI Embeddings Engine", () => {
    it("creates an embedding using the configured endpoint and settings", async () => {
        const { OpenAI, calls } = loadEmbeddings();

        const result = await OpenAI.createEmbedding("  Hello world  ");

        assert.deepEqual(result, [0.1, 0.2, 0.3]);
        assert.equal(calls.clients.length, 1);
        assert.deepEqual(calls.clients[0], {
            apiKey: "test-embedding-key",
            baseURL: "http://192.168.1.205:1235/v1",
            timeout: 45000,
            maxRetries: 2
        });
        assert.deepEqual(calls.requests[0], {
            model: "qwen-embedding-test",
            input: "Hello world",
            dimensions: 3,
            encoding_format: "float"
        });
    });

    it("uses a temporary dimensions override without changing saved settings", async () => {
        const { OpenAI, calls, settings } = loadEmbeddings({
            embedding: [0.1, 0.2, 0.3, 0.4, 0.5]
        });

        const result = await OpenAI.createEmbedding("migration test", {
            dimensions: 5
        });

        assert.deepEqual(result, [0.1, 0.2, 0.3, 0.4, 0.5]);
        assert.equal(calls.requests[0].dimensions, 5);
        assert.equal(settings.embeddingDimensions, 3);
    });

    it("validates the returned vector against temporary dimensions", async () => {
        const { OpenAI, calls, settings } = loadEmbeddings({
            embedding: [0.1, 0.2, 0.3]
        });

        await assert.rejects(
            OpenAI.createEmbedding("migration test", { dimensions: 5 }),
            /dimension mismatch: expected 5, received 3/
        );

        assert.equal(calls.requests[0].dimensions, 5);
        assert.equal(settings.embeddingDimensions, 3);
    });

    it("supports omitting request dimensions with a temporary override", async () => {
        const { OpenAI, calls, settings } = loadEmbeddings({
            embedding: [0.1, 0.2, 0.3, 0.4, 0.5]
        });

        const result = await OpenAI.createEmbedding("migration test", {
            dimensions: 5,
            sendDimensions: false
        });

        assert.equal(result.length, 5);
        assert.equal("dimensions" in calls.requests[0], false);
        assert.equal(settings.embeddingDimensions, 3);
        assert.equal(settings.embeddingSendDimensions, true);
    });

    it("reuses the client when connection settings are unchanged", async () => {
        const { OpenAI, calls } = loadEmbeddings();

        await OpenAI.createEmbedding("first");
        await OpenAI.createEmbedding("second");

        assert.equal(calls.clients.length, 1);
        assert.equal(calls.requests.length, 2);
    });

    it("recreates the client when connection settings change", async () => {
        const { OpenAI, calls, settings } = loadEmbeddings();

        await OpenAI.createEmbedding("first");

        settings.embeddingApiKey = "new-key";
        await OpenAI.createEmbedding("second");

        assert.equal(calls.clients.length, 2);
        assert.equal(calls.clients[1].apiKey, "new-key");
    });

    it("rejects empty or non-string input", async () => {
        const { OpenAI, calls } = loadEmbeddings();

        for (const input of ["", "   ", null, undefined, 123]) {
            await assert.rejects(
                OpenAI.createEmbedding(input),
                /non-empty string/
            );
        }

        assert.equal(calls.clients.length, 0);
    });

    it("works independently of the obsolete global provider setting", async () => {
        const { OpenAI, calls } = loadEmbeddings();

        const result = await OpenAI.createEmbedding("test");

        assert.deepEqual(result, [0.1, 0.2, 0.3]);
        assert.equal(calls.clients.length, 1);
    });

    it("allows endpoints that do not require an API key", async () => {
        const { OpenAI, calls, settings } = loadEmbeddings();

        settings.embeddingApiKey = "";

        const result = await OpenAI.createEmbedding("test");

        assert.deepEqual(result, [0.1, 0.2, 0.3]);
        assert.equal(calls.clients.length, 1);
        assert.equal(calls.clients[0].apiKey, "not-needed");
    });

    it("omits dimensions when the option is disabled", async () => {
        const { OpenAI, calls, settings } = loadEmbeddings();

        settings.embeddingSendDimensions = false;

        const result = await OpenAI.createEmbedding("test");

        assert.deepEqual(result, [0.1, 0.2, 0.3]);
        assert.deepEqual(calls.requests[0], {
            model: "qwen-embedding-test",
            input: "test",
            encoding_format: "float"
        });
    });

    it("still validates returned dimensions when request dimensions are omitted", async () => {
        const { OpenAI, settings } = loadEmbeddings({
            embedding: [0.1, 0.2]
        });

        settings.embeddingSendDimensions = false;

        await assert.rejects(
            OpenAI.createEmbedding("test"),
            /dimension mismatch: expected 3, received 2/
        );
    });

    it("rejects missing model", async () => {
        const { OpenAI, calls, settings } = loadEmbeddings();

        settings.embeddingModel = "";

        await assert.rejects(
            OpenAI.createEmbedding("test"),
            /model is not configured/
        );

        assert.equal(calls.requests.length, 0);
    });

    it("rejects invalid dimensions", async () => {
        const { OpenAI, calls, settings } = loadEmbeddings();

        for (const dimensions of [0, -1, 1.5, NaN, Infinity, "3"]) {
            settings.embeddingDimensions = dimensions;

            await assert.rejects(
                OpenAI.createEmbedding("test"),
                /positive integer/
            );
        }

        assert.equal(calls.requests.length, 0);
    });

    it("rejects an embedding with the wrong dimension", async () => {
        const { OpenAI } = loadEmbeddings({
            embedding: [0.1, 0.2]
        });

        await assert.rejects(
            OpenAI.createEmbedding("test"),
            /dimension mismatch: expected 3, received 2/
        );
    });

    it("rejects non-finite vector values", async () => {
        const { OpenAI } = loadEmbeddings({
            embedding: [0.1, NaN, 0.3]
        });

        await assert.rejects(
            OpenAI.createEmbedding("test"),
            /non-finite values/
        );
    });

    it("rejects a malformed provider response", async () => {
        const { OpenAI } = loadEmbeddings({
            create: async () => ({ data: [] })
        });

        await assert.rejects(
            OpenAI.createEmbedding("test"),
            /invalid embedding/
        );
    });

    it("recreates the client when Base URL or timeout changes", async () => {
        const { OpenAI, calls, settings } = loadEmbeddings();

        await OpenAI.createEmbedding("first");

        settings.embeddingBaseUrl = "http://localhost:1234/v1";
        await OpenAI.createEmbedding("second");

        settings.embeddingTimeout = 30000;
        await OpenAI.createEmbedding("third");

        assert.equal(calls.clients.length, 3);
        assert.equal(
            calls.clients[1].baseURL,
            "http://localhost:1234/v1"
        );
        assert.equal(calls.clients[2].timeout, 30000);
    });

    it("rejects a missing Base URL before creating the client", async () => {
        const { OpenAI, calls, settings } = loadEmbeddings();

        settings.embeddingBaseUrl = "";

        await assert.rejects(
            OpenAI.createEmbedding("test"),
            /Embeddings Base URL is not configured/
        );

        assert.equal(calls.clients.length, 0);
        assert.equal(calls.requests.length, 0);
    });

    it("rejects malformed embedding values and response structures", async () => {
        for (const embedding of [null, undefined, {}, "0.1,0.2,0.3"]) {
            const { OpenAI } = loadEmbeddings({ embedding });

            await assert.rejects(
                OpenAI.createEmbedding("test"),
                /invalid embedding/
            );
        }

        for (const response of [null, {}, { data: null }, { data: [{}] }]) {
            const { OpenAI } = loadEmbeddings({
                create: async () => response
            });

            await assert.rejects(
                OpenAI.createEmbedding("test"),
                /invalid embedding/
            );
        }
    });

    it("propagates provider errors", async () => {
        const { OpenAI } = loadEmbeddings({
            create: async () => {
                throw new Error("Provider unavailable");
            }
        });

        await assert.rejects(
            OpenAI.createEmbedding("test"),
            /Provider unavailable/
        );
    });
});
