"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();

describe("AI public interface", () => {
    it("exposes LLM and embeddings through one entry point", () => {
        const llm = {
            chat: async () => ({}),
            stream: async () => ({}),
            listModels: async () => ({})
        };

        const embeddings = {
            create: async () => [0.1, 0.2, 0.3]
        };

        const AI = proxyquire("../src/ai", {
            "./llm": llm,
            "./embeddings": embeddings
        });

        assert.strictEqual(AI.LLM, llm);
        assert.strictEqual(AI.Embeddings, embeddings);
        assert.equal(typeof AI.LLM.chat, "function");
        assert.equal(typeof AI.LLM.stream, "function");
        assert.equal(typeof AI.LLM.listModels, "function");
        assert.equal(typeof AI.Embeddings.create, "function");
        assert.equal("getModels" in AI.LLM, false);
    });

    it("exports listModels without the obsolete getModels alias", () => {
        const provider = {
            chat: async () => ({}),
            stream: async () => ({}),
            listModels: async () => ({})
        };

        const LLM = proxyquire("../src/ai/llm", {
            "./openai-compatible": provider
        });

        assert.strictEqual(LLM.listModels, provider.listModels);
        assert.equal("getModels" in LLM, false);
    });
});
