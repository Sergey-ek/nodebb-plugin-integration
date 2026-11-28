"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();

function loadLLM(options = {}) {
    const calls = {
        clients: [],
        completions: [],
        requestOptions: [],
        modelLists: 0
    };

    const settings = {
        llmBaseUrl: "http://192.168.1.205:1235/v1",
        llmApiKey: "",
        llmModel: "qwen-test",
        llmTimeout: 60000
    };

    class FakeOpenAI {
        constructor(config) {
            calls.clients.push(config);

            this.chat = {
                completions: {
                    create: async (params, requestOptions) => {
                        calls.completions.push(params);
                        calls.requestOptions.push(requestOptions);

                        if (options.create) {
                            return options.create(params, requestOptions);
                        }

                        return {
                            id: "chat-1",
                            model: params.model,
                            choices: [{
                                index: 0,
                                message: {
                                    role: "assistant",
                                    content: "Hello"
                                },
                                finish_reason: "stop"
                            }]
                        };
                    }
                }
            };

            this.models = {
                list: async () => {
                    calls.modelLists++;

                    return {
                        data: [
                            { id: "qwen-test", object: "model" },
                            { id: "qwen-other", object: "model" }
                        ]
                    };
                }
            };
        }
    }

    const LLM = proxyquire("../src/ai/llm/openai-compatible", {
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

    return { LLM, calls, settings };
}

describe("AI LLM Engine", () => {
    it("creates a chat completion using configured model and endpoint", async () => {
        const { LLM, calls } = loadLLM();

        const result = await LLM.chat({
            messages: [
                { role: "user", content: "Hello" }
            ]
        });

        assert.equal(result.choices[0].message.content, "Hello");
        assert.equal(calls.clients.length, 1);
        assert.equal(
            calls.clients[0].baseURL,
            "http://192.168.1.205:1235/v1"
        );
        assert.equal(calls.clients[0].apiKey, "not-needed");
        assert.equal(calls.completions[0].model, "qwen-test");
        assert.equal(calls.completions[0].stream, false);
    });

    it("passes AbortSignal as request options for chat", async () => {
        const { LLM, calls } = loadLLM();
        const controller = new AbortController();

        await LLM.chat({
            messages: [{ role: "user", content: "Hello" }],
            signal: controller.signal
        });

        assert.equal(calls.requestOptions[0].signal, controller.signal);
        assert.equal(
            Object.hasOwn(calls.completions[0], "signal"),
            false
        );
    });

    it("allows overriding the configured model", async () => {
        const { LLM, calls } = loadLLM();

        await LLM.chat({
            model: "qwen-custom",
            messages: [{ role: "user", content: "Hello" }]
        });

        assert.equal(calls.completions[0].model, "qwen-custom");
    });

    it("passes tool calling options to the API", async () => {
        const { LLM, calls } = loadLLM();

        const tools = [{
            type: "function",
            function: {
                name: "get_time",
                description: "Get current time",
                parameters: { type: "object", properties: {} }
            }
        }];

        await LLM.chat({
            messages: [{ role: "user", content: "What time is it?" }],
            tools,
            tool_choice: "auto"
        });

        assert.deepEqual(calls.completions[0].tools, tools);
        assert.equal(calls.completions[0].tool_choice, "auto");
    });

    it("rejects an empty messages array", async () => {
        const { LLM } = loadLLM();

        await assert.rejects(
            LLM.chat({ messages: [] }),
            /non-empty array/
        );
    });

    it("requires a model when none is configured", async () => {
        const { LLM, settings } = loadLLM();

        settings.llmModel = "";

        await assert.rejects(
            LLM.chat({
                messages: [{ role: "user", content: "Hello" }]
            }),
            /LLM model is not configured/
        );
    });

    it("lists available models", async () => {
        const { LLM, calls } = loadLLM();

        const result = await LLM.listModels();

        assert.deepEqual(
            result.data.map(model => model.id),
            ["qwen-test", "qwen-other"]
        );
        assert.equal(calls.modelLists, 1);
    });

    it("streams text and returns the completed response", async () => {
        async function* chunks() {
            yield {
                id: "stream-1",
                model: "qwen-test",
                choices: [{
                    delta: { role: "assistant", content: "Hello" },
                    finish_reason: null
                }]
            };

            yield {
                id: "stream-1",
                model: "qwen-test",
                choices: [{
                    delta: { content: " world" },
                    finish_reason: null
                }]
            };

            yield {
                id: "stream-1",
                model: "qwen-test",
                choices: [{
                    delta: {},
                    finish_reason: "stop"
                }]
            };
        }

        const { LLM, calls } = loadLLM({
            create: async () => chunks()
        });

        const tokens = [];

        const result = await LLM.stream({
            messages: [{ role: "user", content: "Hello" }],
            onToken: token => tokens.push(token)
        });

        assert.deepEqual(tokens, ["Hello", " world"]);
        assert.equal(result.choices[0].message.content, "Hello world");
        assert.equal(result.choices[0].finish_reason, "stop");
        assert.equal(calls.completions[0].stream, true);
    });

    it("passes AbortSignal as request options for streaming", async () => {
        async function* chunks() {
            yield {
                choices: [{
                    delta: { content: "Hello" },
                    finish_reason: "stop"
                }]
            };
        }

        const { LLM, calls } = loadLLM({
            create: async () => chunks()
        });
        const controller = new AbortController();

        await LLM.stream({
            messages: [{ role: "user", content: "Hello" }],
            signal: controller.signal
        });

        assert.equal(calls.requestOptions[0].signal, controller.signal);
        assert.equal(
            Object.hasOwn(calls.completions[0], "signal"),
            false
        );
    });

    it("assembles streamed tool calls", async () => {
        async function* chunks() {
            yield {
                choices: [{
                    delta: {
                        tool_calls: [{
                            index: 0,
                            id: "call_1",
                            type: "function",
                            function: {
                                name: "get_",
                                arguments: "{\"city\":"
                            }
                        }]
                    },
                    finish_reason: null
                }]
            };

            yield {
                choices: [{
                    delta: {
                        tool_calls: [{
                            index: 0,
                            function: {
                                name: "weather",
                                arguments: "\"London\"}"
                            }
                        }]
                    },
                    finish_reason: null
                }]
            };

            yield {
                choices: [{
                    delta: {},
                    finish_reason: "tool_calls"
                }]
            };
        }

        const { LLM } = loadLLM({
            create: async () => chunks()
        });

        const result = await LLM.stream({
            messages: [{ role: "user", content: "Weather?" }]
        });

        assert.deepEqual(
            result.choices[0].message.tool_calls,
            [{
                id: "call_1",
                type: "function",
                function: {
                    name: "get_weather",
                    arguments: "{\"city\":\"London\"}"
                }
            }]
        );

        assert.equal(result.choices[0].finish_reason, "tool_calls");
    });

    it("passes every streamed chunk to onChunk and awaits callbacks", async () => {
        const first = {
            id: "stream-1",
            created: 0,
            choices: [{ delta: { content: "Hello" }, finish_reason: null }]
        };
        const second = {
            id: "stream-1",
            choices: [{ delta: { content: " world" }, finish_reason: "stop" }]
        };

        async function* chunks() {
            yield first;
            yield second;
        }

        const { LLM } = loadLLM({ create: async () => chunks() });
        const received = [];
        const tokens = [];

        const result = await LLM.stream({
            messages: [{ role: "user", content: "Hello" }],
            onChunk: async chunk => {
                await Promise.resolve();
                received.push(chunk);
            },
            onToken: async token => {
                await Promise.resolve();
                tokens.push(token);
            }
        });

        assert.deepEqual(received, [first, second]);
        assert.deepEqual(tokens, ["Hello", " world"]);
        assert.equal(result.created, 0);
    });

    it("propagates errors thrown by streaming callbacks", async () => {
        async function* chunks() {
            yield {
                choices: [{
                    delta: { content: "Hello" },
                    finish_reason: null
                }]
            };
        }

        const { LLM } = loadLLM({ create: async () => chunks() });

        await assert.rejects(
            LLM.stream({
                messages: [{ role: "user", content: "Hello" }],
                onChunk: async () => {
                    throw new Error("onChunk failed");
                }
            }),
            /onChunk failed/
        );

        await assert.rejects(
            LLM.stream({
                messages: [{ role: "user", content: "Hello" }],
                onToken: async () => {
                    throw new Error("onToken failed");
                }
            }),
            /onToken failed/
        );
    });

    it("rejects invalid streaming callbacks", async () => {
        const { LLM } = loadLLM();
        const messages = [{ role: "user", content: "Hello" }];

        await assert.rejects(
            LLM.stream({ messages, onToken: "invalid" }),
            /onToken must be a function/
        );

        await assert.rejects(
            LLM.stream({ messages, onChunk: {} }),
            /onChunk must be a function/
        );
    });

    it("allows overriding the configured model when streaming", async () => {
        async function* chunks() {
            yield {
                model: "qwen-custom",
                choices: [{
                    delta: { content: "Hello" },
                    finish_reason: "stop"
                }]
            };
        }

        const { LLM, calls } = loadLLM({ create: async () => chunks() });

        const result = await LLM.stream({
            model: "qwen-custom",
            messages: [{ role: "user", content: "Hello" }]
        });

        assert.equal(calls.completions[0].model, "qwen-custom");
        assert.equal(result.model, "qwen-custom");
    });

    it("recreates the client when API key or timeout changes", async () => {
        const { LLM, calls, settings } = loadLLM();

        await LLM.chat({
            messages: [{ role: "user", content: "First" }]
        });

        settings.llmApiKey = "new-api-key";

        await LLM.chat({
            messages: [{ role: "user", content: "Second" }]
        });

        settings.llmTimeout = 30000;

        await LLM.chat({
            messages: [{ role: "user", content: "Third" }]
        });

        assert.equal(calls.clients.length, 3);
        assert.equal(calls.clients[1].apiKey, "new-api-key");
        assert.equal(calls.clients[2].timeout, 30000);
    });

    it("recreates the client when connection settings change", async () => {
        const { LLM, calls, settings } = loadLLM();

        await LLM.chat({
            messages: [{ role: "user", content: "First" }]
        });

        settings.llmBaseUrl = "http://localhost:1234/v1";

        await LLM.chat({
            messages: [{ role: "user", content: "Second" }]
        });

        assert.equal(calls.clients.length, 2);
        assert.equal(
            calls.clients[1].baseURL,
            "http://localhost:1234/v1"
        );
    });
});
