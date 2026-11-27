"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();

const TOKEN = "a".repeat(64);

function createResponse(options = {}) {
    const listeners = {};

    return {
        statusCode: 200,
        headers: {},
        body: null,
        chunks: [],
        listeners,
        writeResults: [...(options.writeResults || [])],
        writeErrors: [...(options.writeErrors || [])],
        destroyed: false,
        writableEnded: false,

        set(name, value) {
            if (typeof name === "object") {
                Object.assign(this.headers, name);
            } else {
                this.headers[name] = value;
            }
            return this;
        },

        status(code) {
            this.statusCode = code;
            return this;
        },

        json(body) {
            this.body = body;
            this.writableEnded = true;
            return this;
        },

        on(event, callback) {
            (listeners[event] ||= []).push(callback);
            return this;
        },

        once(event, callback) {
            const wrapped = (...args) => {
                this.removeListener(event, wrapped);
                callback(...args);
            };

            wrapped.listener = callback;
            return this.on(event, wrapped);
        },

        removeListener(event, callback) {
            if (listeners[event]) {
                listeners[event] = listeners[event].filter(
                    (listener) =>
                        listener !== callback &&
                        listener.listener !== callback
                );
            }
            return this;
        },

        emit(event, ...args) {
            for (const callback of [...(listeners[event] || [])]) {
                callback(...args);
            }
        },

        listenerCount(event) {
            return (listeners[event] || []).length;
        },

        flushHeaders() {
            this.headersFlushed = true;
        },

        write(chunk) {
            if (this.writeErrors.length) {
                throw this.writeErrors.shift();
            }

            this.chunks.push(chunk);

            if (this.writeResults.length) {
                return this.writeResults.shift();
            }

            return true;
        },

        end() {
            this.writableEnded = true;
        }
    };
}

function createRequest(body = {}, token = TOKEN) {
    const listeners = {};

    return {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        body,

        on(event, callback) {
            (listeners[event] ||= []).push(callback);
            return this;
        },

        emit(event, ...args) {
            for (const callback of [...(listeners[event] || [])]) {
                callback(...args);
            }
        }
    };
}

function createApi(options = {}) {
    const Config = {
        async get() {
            return { aiApiToken: TOKEN };
        },
        ...options.Config
    };

    const AI = {
        LLM: {
            async chat() {
                return { id: "chat-test" };
            },
            async stream() {},
            async listModels() {
                return { data: [{ id: "test-model" }] };
            },
            ...options.LLM
        }
    };

    return proxyquire("../src/routes/ai-api", {
        "../config": Config,
        "../ai": AI
    });
}

describe("AI API authentication", () => {
    it("rejects requests without a token", async () => {
        const API = createApi();
        const req = createRequest({}, null);
        const res = createResponse();
        let nextCalled = false;

        await API.auth(req, res, () => {
            nextCalled = true;
        });

        assert.equal(res.statusCode, 401);
        assert.equal(nextCalled, false);
        assert.equal(res.headers["WWW-Authenticate"], "Bearer");
    });

    it("rejects an incorrect token", async () => {
        const API = createApi();
        const req = createRequest({}, "b".repeat(64));
        const res = createResponse();

        await API.auth(req, res, () => {
            assert.fail("next must not be called");
        });

        assert.equal(res.statusCode, 401);
    });

    it("accepts its own token without requiring MCP settings", async () => {
        const API = createApi({
            Config: {
                async get() {
                    return { aiApiToken: TOKEN, mcpEnabled: false };
                }
            }
        });

        const req = createRequest();
        const res = createResponse();
        let nextCalled = false;

        await API.auth(req, res, () => {
            nextCalled = true;
        });

        assert.equal(nextCalled, true);
        assert.equal(res.statusCode, 200);
    });
});

describe("AI API models", () => {
    it("returns the configured LLM model list", async () => {
        const API = createApi();
        const res = createResponse();

        await API.models(createRequest(), res);

        assert.equal(res.statusCode, 200);
        assert.deepEqual(res.body, {
            data: [{ id: "test-model" }]
        });
        assert.equal(res.headers["Cache-Control"], "no-store");
    });

    it("returns 502 when model discovery fails", async () => {
        const API = createApi({
            LLM: {
                async listModels() {
                    throw new Error("Provider unavailable");
                }
            }
        });

        const res = createResponse();

        await API.models(createRequest(), res);

        assert.equal(res.statusCode, 502);
        assert.equal(res.body.error.type, "server_error");
        assert.equal(res.headers["Cache-Control"], "no-store");
    });
});

describe("AI API chat completions", () => {
    it("rejects an invalid request body", async () => {
        const API = createApi();
        const res = createResponse();

        await API.chatCompletions(
            createRequest({ messages: [] }),
            res
        );

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error.type, "invalid_request_error");
    });

    it("rejects messages that are not objects", async () => {
        const API = createApi({
            LLM: {
                async chat() {
                    assert.fail("LLM must not be called");
                },
                async stream() {
                    assert.fail("LLM must not be called");
                }
            }
        });

        const invalidMessages = [
            [null],
            ["text"],
            [[]],
            [42]
        ];

        for (const messages of invalidMessages) {
            const res = createResponse();

            await API.chatCompletions(
                createRequest({ messages }),
                res
            );

            assert.equal(res.statusCode, 400);
            assert.equal(res.body.error.type, "invalid_request_error");
        }
    });

    it("returns a non-streaming chat completion", async () => {
        let received;

        const API = createApi({
            LLM: {
                async chat(params) {
                    received = params;
                    return { id: "completion-123" };
                }
            }
        });

        const body = {
            model: "qwen-test",
            messages: [{ role: "user", content: "Hello" }]
        };

        const res = createResponse();

        await API.chatCompletions(createRequest(body), res);

        assert.deepEqual(received, body);
        assert.deepEqual(res.body, { id: "completion-123" });
        assert.equal(res.statusCode, 200);
        assert.equal(res.headers["Cache-Control"], "no-store");
    });

    it("preserves multimodal and tool messages without modification", async () => {
        let received;

        const API = createApi({
            LLM: {
                async chat(params) {
                    received = params;
                    return { id: "completion-compatible" };
                }
            }
        });

        const body = {
            model: "qwen-test",
            messages: [
                {
                    role: "user",
                    content: [
                        { type: "text", text: "Describe this image" },
                        {
                            type: "image_url",
                            image_url: {
                                url: "data:image/png;base64,AAAA"
                            }
                        }
                    ]
                },
                {
                    role: "assistant",
                    content: null,
                    tool_calls: [{
                        id: "call-1",
                        type: "function",
                        function: {
                            name: "get_weather",
                            arguments: "{\"city\":\"London\"}"
                        }
                    }]
                },
                {
                    role: "tool",
                    tool_call_id: "call-1",
                    content: "{\"temperature\":18}"
                }
            ]
        };

        const res = createResponse();

        await API.chatCompletions(createRequest(body), res);

        assert.deepEqual(received, body);
        assert.deepEqual(res.body, { id: "completion-compatible" });
        assert.equal(res.statusCode, 200);
    });

    it("returns 502 when the LLM request fails", async () => {
        const API = createApi({
            LLM: {
                async chat() {
                    throw new Error("Provider unavailable");
                }
            }
        });

        const res = createResponse();

        await API.chatCompletions(
            createRequest({
                messages: [{ role: "user", content: "Hello" }]
            }),
            res
        );

        assert.equal(res.statusCode, 502);
        assert.equal(res.body.error.type, "server_error");
        assert.equal(res.headers["Cache-Control"], "no-store");
    });

    it("forwards streaming chunks and terminates with DONE without aborting", async () => {
        let received;

        const API = createApi({
            LLM: {
                async stream(params) {
                    received = params;

                    await params.onChunk({
                        id: "stream-1",
                        choices: [{
                            index: 0,
                            delta: { content: "Hello" }
                        }]
                    });
                }
            }
        });

        const res = createResponse();

        await API.chatCompletions(
            createRequest({
                model: "qwen-test",
                messages: [{ role: "user", content: "Hello" }],
                stream: true
            }),
            res
        );

        assert.equal(typeof received.signal?.aborted, "boolean");
        assert.equal(received.signal.aborted, false);
        assert.equal(typeof received.onChunk, "function");
        assert.equal(res.statusCode, 200);
        assert.equal(
            res.headers["Content-Type"],
            "text/event-stream; charset=utf-8"
        );
        assert.equal(res.headers["X-Accel-Buffering"], "no");
        assert.equal(res.headersFlushed, true);
        assert.equal(res.chunks.length, 2);
        assert.match(res.chunks[0], /"content":"Hello"/);
        assert.equal(res.chunks[1], "data: [DONE]\n\n");
        assert.equal(res.writableEnded, true);
    });

    it("aborts the LLM request when the client disconnects", async () => {
        let received;
        let releaseStream;

        const streamGate = new Promise((resolve) => {
            releaseStream = resolve;
        });

        const API = createApi({
            LLM: {
                async stream(params) {
                    received = params;
                    await streamGate;
                }
            }
        });

        const req = createRequest({
            model: "qwen-test",
            messages: [{ role: "user", content: "Hello" }],
            stream: true
        });
        const res = createResponse();

        const pending = API.chatCompletions(req, res);

        assert.ok(received);
        assert.equal(received.signal.aborted, false);

        req.emit("aborted");

        assert.equal(received.signal.aborted, true);

        releaseStream();
        await pending;

        assert.equal(res.chunks.length, 0);
        assert.equal(res.writableEnded, false);
    });

    it("waits for drain when the response buffer is full", async () => {
        let received;

        const API = createApi({
            LLM: {
                async stream(params) {
                    received = params;
                    await params.onChunk({
                        id: "stream-backpressure",
                        choices: [{
                            index: 0,
                            delta: { content: "Hello" }
                        }]
                    });
                }
            }
        });

        const req = createRequest({
            messages: [{ role: "user", content: "Hello" }],
            stream: true
        });
        const res = createResponse({ writeResults: [false, true] });

        const pending = API.chatCompletions(req, res);

        assert.ok(received);
        assert.equal(res.chunks.length, 1);
        assert.equal(res.writableEnded, false);
        assert.equal(res.listenerCount("drain"), 1);

        res.emit("drain");
        await pending;

        assert.equal(received.signal.aborted, false);
        assert.equal(res.chunks.length, 2);
        assert.equal(res.chunks[1], "data: [DONE]\n\n");
        assert.equal(res.writableEnded, true);
        assert.equal(res.listenerCount("drain"), 0);
    });

    it("cancels drain waiting when the response emits an error", async () => {
        let received;

        const API = createApi({
            LLM: {
                async stream(params) {
                    received = params;
                    await params.onChunk({
                        id: "stream-response-error",
                        choices: [{
                            index: 0,
                            delta: { content: "Hello" }
                        }]
                    });
                }
            }
        });

        const req = createRequest({
            messages: [{ role: "user", content: "Hello" }],
            stream: true
        });
        const res = createResponse({ writeResults: [false] });

        const pending = API.chatCompletions(req, res);

        assert.ok(received);
        assert.equal(res.listenerCount("drain"), 1);

        res.emit("error", new Error("Socket error"));
        await pending;

        assert.equal(received.signal.aborted, true);
        assert.equal(res.chunks.length, 1);
        assert.equal(res.writableEnded, false);
        assert.equal(res.listenerCount("drain"), 0);
    });

    it("cancels drain waiting when the response closes", async () => {
        let received;

        const API = createApi({
            LLM: {
                async stream(params) {
                    received = params;
                    await params.onChunk({
                        id: "stream-response-close",
                        choices: [{
                            index: 0,
                            delta: { content: "Hello" }
                        }]
                    });
                }
            }
        });

        const req = createRequest({
            messages: [{ role: "user", content: "Hello" }],
            stream: true
        });
        const res = createResponse({ writeResults: [false] });

        const pending = API.chatCompletions(req, res);

        assert.ok(received);
        assert.equal(res.listenerCount("drain"), 1);

        res.destroyed = true;
        res.emit("close");
        await pending;

        assert.equal(received.signal.aborted, true);
        assert.equal(res.chunks.length, 1);
        assert.equal(res.writableEnded, false);
        assert.equal(res.listenerCount("drain"), 0);
    });

    it("aborts when writing an SSE chunk throws", async () => {
        let received;

        const API = createApi({
            LLM: {
                async stream(params) {
                    received = params;
                    await params.onChunk({
                        id: "stream-write-error",
                        choices: [{
                            index: 0,
                            delta: { content: "Hello" }
                        }]
                    });
                }
            }
        });

        const req = createRequest({
            messages: [{ role: "user", content: "Hello" }],
            stream: true
        });
        const res = createResponse({
            writeErrors: [new Error("Socket write failed")]
        });

        await API.chatCompletions(req, res);

        assert.ok(received);
        assert.equal(received.signal.aborted, true);
        assert.equal(res.chunks.length, 0);
        assert.equal(res.writableEnded, false);
    });

    it("cancels drain waiting when the client disconnects", async () => {
        let received;

        const API = createApi({
            LLM: {
                async stream(params) {
                    received = params;
                    await params.onChunk({
                        id: "stream-abort-backpressure",
                        choices: [{
                            index: 0,
                            delta: { content: "Hello" }
                        }]
                    });
                }
            }
        });

        const req = createRequest({
            messages: [{ role: "user", content: "Hello" }],
            stream: true
        });
        const res = createResponse({ writeResults: [false] });

        const pending = API.chatCompletions(req, res);

        assert.ok(received);
        assert.equal(res.listenerCount("drain"), 1);

        req.emit("aborted");
        await pending;

        assert.equal(received.signal.aborted, true);
        assert.equal(res.chunks.length, 1);
        assert.notEqual(res.chunks.at(-1), "data: [DONE]\n\n");
        assert.equal(res.writableEnded, false);
        assert.equal(res.listenerCount("drain"), 0);
    });

    it("aborts when writing the DONE frame throws", async () => {
        let received;

        const API = createApi({
            LLM: {
                async stream(params) {
                    received = params;
                }
            }
        });

        const res = createResponse({
            writeErrors: [new Error("DONE write failed")]
        });

        await API.chatCompletions(
            createRequest({
                messages: [{ role: "user", content: "Hello" }],
                stream: true
            }),
            res
        );

        assert.ok(received);
        assert.equal(received.signal.aborted, true);
        assert.equal(res.chunks.length, 0);
        assert.equal(res.writableEnded, false);
    });

    it("sends an SSE error frame when the provider fails after partial output", async () => {
        let received;

        const API = createApi({
            LLM: {
                async stream(params) {
                    received = params;

                    await params.onChunk({
                        id: "stream-partial-error",
                        choices: [{
                            index: 0,
                            delta: { content: "Partial response" }
                        }]
                    });

                    throw new Error("Provider internal error");
                }
            }
        });

        const res = createResponse();

        await API.chatCompletions(
            createRequest({
                messages: [{ role: "user", content: "Hello" }],
                stream: true
            }),
            res
        );

        assert.ok(received);
        assert.equal(res.statusCode, 200);
        assert.equal(received.signal.aborted, false);
        assert.equal(res.chunks.length, 2);
        assert.match(res.chunks[0], /Partial response/);

        const errorFrame = res.chunks[1];
        assert.match(errorFrame, /^data: /);

        const payload = JSON.parse(errorFrame.slice(6).trim());

        assert.deepEqual(payload, {
            error: {
                message: "LLM streaming request failed",
                type: "server_error"
            }
        });

        assert.equal(res.writableEnded, true);
        assert.equal(
            res.chunks.includes("data: [DONE]\n\n"),
            false
        );
    });

    it("does not retry when writing the SSE error frame throws", async () => {
        let received;

        const API = createApi({
            LLM: {
                async stream(params) {
                    received = params;
                    throw new Error("Provider failed");
                }
            }
        });

        const res = createResponse({
            writeErrors: [new Error("Error frame write failed")]
        });

        await API.chatCompletions(
            createRequest({
                messages: [{ role: "user", content: "Hello" }],
                stream: true
            }),
            res
        );

        assert.ok(received);
        assert.equal(received.signal.aborted, true);
        assert.equal(res.chunks.length, 0);
        assert.equal(res.writableEnded, false);
    });
});
