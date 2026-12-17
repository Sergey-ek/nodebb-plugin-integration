"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();

const BASE_URL = "http://192.168.1.205:1235/v1";
const API_KEY = "test-openai-compatible-secret";

function loadOpenAI(options = {}) {
    const calls = {
        clients: [],
        modelLists: 0,
        embeddings: [],
        agents: [],
        fetches: []
    };

    class FakeOpenAI {
        constructor(config) {
            calls.clients.push(config);

            this.models = {
                list: async () => {
                    calls.modelLists++;

                    if (options.modelsError) {
                        throw options.modelsError;
                    }

                    return options.modelsResponse || {
                        data: [
                            { id: "qwen-test" },
                            { id: "embedding-test" }
                        ]
                    };
                }
            };

            this.embeddings = {
                create: async params => {
                    calls.embeddings.push(params);

                    if (options.embeddingError) {
                        throw options.embeddingError;
                    }

                    if (options.embeddingResponse) {
                        return options.embeddingResponse;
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

    class FakeAgent {
        constructor(options) {
            this.options = options;
            calls.agents.push(this);
        }
    }

    const undiciStub = {
        Agent: FakeAgent,
        fetch: async (url, init = {}) => {
            calls.fetches.push({ url, init });
            return { ok: true };
        }
    };

    const OpenAICompatible = proxyquire(
        "../src/ai/openai-compatible",
        {
            openai: FakeOpenAI,
            undici: undiciStub
        }
    );

    return { OpenAICompatible, calls };
}

function connection(overrides = {}) {
    return {
        baseURL: BASE_URL,
        apiKey: API_KEY,
        timeout: 45000,
        ...overrides
    };
}

describe("Shared OpenAI-compatible client", () => {
    it("creates a client with normalized connection settings", () => {
        const { OpenAICompatible, calls } = loadOpenAI();

        OpenAICompatible.createClient(connection({
            apiKey: `  ${API_KEY}  `
        }));

        assert.equal(calls.clients.length, 1);
        assert.equal(calls.clients.length, 1);
        assert.equal(calls.clients[0].apiKey, API_KEY);
        assert.equal(calls.clients[0].baseURL, BASE_URL);
        assert.equal(calls.clients[0].timeout, 45000);
        assert.equal(calls.clients[0].maxRetries, 0);
        assert.equal(typeof calls.clients[0].fetch, "function");
        assert.equal(calls.agents.length, 1);
        assert.deepEqual(calls.agents[0].options, {
            headersTimeout: 45000,
            bodyTimeout: 45000
        });
    });

    it("passes the configured Agent to Undici fetch", async () => {
        const { OpenAICompatible, calls } = loadOpenAI();

        const client = OpenAICompatible.createClient(connection());

        await calls.clients[0].fetch("http://example.test/v1/models", {
            method: "GET"
        });

        assert.equal(calls.fetches.length, 1);
        assert.equal(
            calls.fetches[0].init.dispatcher,
            calls.agents[0]
        );
        assert.equal(calls.fetches[0].init.method, "GET");
    });

    it("uses separate Agents for different configured timeouts", () => {
        const { OpenAICompatible, calls } = loadOpenAI();

        OpenAICompatible.createClient(connection({ timeout: 60000 }));
        OpenAICompatible.createClient(connection({ timeout: 120000 }));

        assert.equal(calls.agents.length, 2);
        assert.deepEqual(
            calls.agents.map(agent => agent.options),
            [
                { headersTimeout: 60000, bodyTimeout: 60000 },
                { headersTimeout: 120000, bodyTimeout: 120000 }
            ]
        );
    });

    it("uses a placeholder API key for endpoints without authentication", () => {
        const { OpenAICompatible, calls } = loadOpenAI();

        OpenAICompatible.createClient(connection({ apiKey: "" }));

        assert.equal(calls.clients[0].apiKey, "not-needed");
    });

    it("rejects an invalid Base URL before creating a client", () => {
        const { OpenAICompatible, calls } = loadOpenAI();

        assert.throws(
            () => OpenAICompatible.createClient(connection({
                baseURL: "not-a-url"
            }))
        );

        assert.equal(calls.clients.length, 0);
    });

    it("rejects API keys containing line breaks", () => {
        const { OpenAICompatible, calls } = loadOpenAI();

        assert.throws(
            () => OpenAICompatible.createClient(connection({
                apiKey: "key-with\nnewline"
            })),
            /Invalid API key/
        );

        assert.equal(calls.clients.length, 0);
    });

    it("lists models using the configured connection", async () => {
        const { OpenAICompatible, calls } = loadOpenAI();

        const result = await OpenAICompatible.listModels(connection());

        assert.deepEqual(result.data.map(model => model.id), [
            "qwen-test",
            "embedding-test"
        ]);
        assert.equal(calls.modelLists, 1);
        assert.equal(calls.clients.length, 1);
        assert.equal(calls.clients[0].apiKey, API_KEY);
        assert.equal(calls.clients[0].baseURL, BASE_URL);
    });

    it("sanitizes API keys and Bearer tokens in model-list errors", async () => {
        const { OpenAICompatible } = loadOpenAI({
            modelsError: new Error(
                `Request failed with ${API_KEY} and Bearer abc.def.ghi`
            )
        });

        await assert.rejects(
            OpenAICompatible.listModels(connection()),
            error => {
                assert.match(error.message, /Could not retrieve API models/);
                assert.ok(!error.message.includes(API_KEY));
                assert.ok(!error.message.includes("abc.def.ghi"));
                assert.match(error.message, /\[REDACTED\]/);
                return true;
            }
        );
    });

    it("sends a real embeddings request and validates the returned vector", async () => {
        const { OpenAICompatible, calls } = loadOpenAI();

        const result = await OpenAICompatible.testEmbedding({
            ...connection(),
            model: "embedding-test",
            dimensions: 3
        });

        assert.deepEqual(result, {
            model: "embedding-test",
            dimensions: 3,
            expectedDimensions: 3,
            matchesExpectedDimensions: true
        });

        assert.equal(calls.embeddings.length, 1);
        assert.deepEqual(calls.embeddings[0], {
            model: "embedding-test",
            input: "NodeBB Integration embeddings connection test",
            encoding_format: "float",
            dimensions: 3
        });
    });

    it("omits dimensions when sendDimensions is disabled", async () => {
        const { OpenAICompatible, calls } = loadOpenAI();

        await OpenAICompatible.testEmbedding({
            ...connection(),
            model: "embedding-test",
            dimensions: 3,
            sendDimensions: false
        });

        assert.deepEqual(calls.embeddings[0], {
            model: "embedding-test",
            input: "NodeBB Integration embeddings connection test",
            encoding_format: "float"
        });
    });

    it("rejects a missing embeddings model before making a request", async () => {
        const { OpenAICompatible, calls } = loadOpenAI();

        await assert.rejects(
            OpenAICompatible.testEmbedding({
                ...connection(),
                dimensions: 3
            }),
            /Embeddings model is not configured/
        );

        assert.equal(calls.embeddings.length, 0);
    });

    it("rejects an empty or malformed embedding vector", async () => {
        for (const embedding of [[], null, "not-a-vector"]) {
            const { OpenAICompatible, calls } = loadOpenAI({ embedding });

            await assert.rejects(
                OpenAICompatible.testEmbedding({
                    ...connection(),
                    model: "embedding-test",
                    dimensions: 3
                }),
                /empty or invalid vector/
            );

            assert.equal(calls.embeddings.length, 1);
        }
    });

    it("rejects non-finite vector values", async () => {
        const { OpenAICompatible } = loadOpenAI({
            embedding: [0.1, Infinity, 0.3]
        });

        await assert.rejects(
            OpenAICompatible.testEmbedding({
                ...connection(),
                model: "embedding-test",
                dimensions: 3
            }),
            /non-finite vector values/
        );
    });

    it("rejects a vector with the wrong dimensions", async () => {
        const { OpenAICompatible } = loadOpenAI({
            embedding: [0.1, 0.2]
        });

        await assert.rejects(
            OpenAICompatible.testEmbedding({
                ...connection(),
                model: "embedding-test",
                dimensions: 3
            }),
            /dimension mismatch: configured 3, received 2/
        );
    });

    it("sanitizes API keys and Bearer tokens in embeddings errors", async () => {
        const { OpenAICompatible } = loadOpenAI({
            embeddingError: new Error(
                `Provider rejected ${API_KEY}; authorization Bearer secret-token`
            )
        });

        await assert.rejects(
            OpenAICompatible.testEmbedding({
                ...connection(),
                model: "embedding-test",
                dimensions: 3
            }),
            error => {
                assert.match(error.message, /Embeddings API request failed/);
                assert.ok(!error.message.includes(API_KEY));
                assert.ok(!error.message.includes("secret-token"));
                assert.match(error.message, /\[REDACTED\]/);
                return true;
            }
        );
    });

    it("redacts secrets and limits standalone sanitized errors", () => {
        const { OpenAICompatible } = loadOpenAI();

        const result = OpenAICompatible.sanitizeError(
            new Error(`Key ${API_KEY}; Bearer token-123`),
            [API_KEY]
        );

        assert.ok(!result.includes(API_KEY));
        assert.ok(!result.includes("token-123"));
        assert.match(result, /\[REDACTED\]/);

        const longResult = OpenAICompatible.sanitizeError(
            new Error("x".repeat(1500))
        );

        assert.equal(longResult.length, 1000);
    });
});
