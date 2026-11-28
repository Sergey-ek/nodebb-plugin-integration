"use strict";

const OpenAICompatible = require("../openai-compatible");
const Config = require("../../config");

let client = null;
let clientFingerprint = null;

function fingerprint(settings) {
    return JSON.stringify([
        settings.llmBaseUrl,
        settings.llmApiKey,
        settings.llmTimeout
    ]);
}

async function getClient() {
    const settings = await Config.get();

    if (!settings.llmBaseUrl) {
        throw new Error("LLM Base URL is not configured");
    }

    const key = fingerprint(settings);

    if (client && clientFingerprint === key) {
        return { client, settings };
    }

    client = OpenAICompatible.createClient({
        baseURL: settings.llmBaseUrl,
        apiKey: settings.llmApiKey,
        timeout: settings.llmTimeout
    });

    clientFingerprint = key;

    return { client, settings };
}

function resolveModel(model, settings) {
    const selected = typeof model === "string" && model.trim()
        ? model.trim()
        : settings.llmModel;

    if (!selected) {
        throw new Error(
            "LLM model is not configured. Set llmModel or provide model."
        );
    }

    return selected;
}

function validateMessages(messages) {
    if (!Array.isArray(messages) || messages.length === 0) {
        throw new TypeError("Messages must be a non-empty array");
    }
}

async function chat(params = {}) {
    const {
        messages,
        model,
        signal,
        ...options
    } = params;

    validateMessages(messages);

    const { client, settings } = await getClient();

    return client.chat.completions.create({
        ...options,
        model: resolveModel(model, settings),
        messages,
        stream: false
    }, signal ? { signal } : undefined);
}

function appendToolCall(toolCalls, delta) {
    if (!Array.isArray(delta)) {
        return;
    }

    for (const item of delta) {
        const index = Number(item.index);

        if (!Number.isSafeInteger(index) || index < 0) {
            continue;
        }

        if (!toolCalls[index]) {
            toolCalls[index] = {
                id: "",
                type: "function",
                function: {
                    name: "",
                    arguments: ""
                }
            };
        }

        const target = toolCalls[index];

        if (item.id) {
            target.id += item.id;
        }

        if (item.type) {
            target.type = item.type;
        }

        if (item.function) {
            if (item.function.name) {
                target.function.name += item.function.name;
            }

            if (item.function.arguments) {
                target.function.arguments += item.function.arguments;
            }
        }
    }
}

async function stream(params = {}) {
    const {
        messages,
        model,
        signal,
        onToken,
        onChunk,
        ...options
    } = params;

    validateMessages(messages);

    if (onToken !== undefined && typeof onToken !== "function") {
        throw new TypeError("onToken must be a function");
    }

    if (onChunk !== undefined && typeof onChunk !== "function") {
        throw new TypeError("onChunk must be a function");
    }

    const { client, settings } = await getClient();

    const response = await client.chat.completions.create({
        ...options,
        model: resolveModel(model, settings),
        messages,
        stream: true
    }, signal ? { signal } : undefined);

    let content = "";
    let responseId;
    let responseModel;
    let created;
    let finishReason = null;
    let role = "assistant";
    let usage;
    const toolCalls = [];

    for await (const chunk of response) {
        responseId = chunk.id || responseId;
        responseModel = chunk.model || responseModel;
        created = chunk.created ?? created;
        usage = chunk.usage || usage;

        if (typeof onChunk === "function") {
            await onChunk(chunk);
        }

        const choice = chunk.choices?.[0];

        if (!choice) {
            continue;
        }

        const delta = choice.delta || {};

        if (delta.role) {
            role = delta.role;
        }

        if (typeof delta.content === "string") {
            content += delta.content;

            if (typeof onToken === "function") {
                await onToken(delta.content, chunk);
            }
        }

        appendToolCall(toolCalls, delta.tool_calls);

        if (choice.finish_reason) {
            finishReason = choice.finish_reason;
        }
    }

    const message = {
        role,
        content
    };

    const completedToolCalls = toolCalls.filter(Boolean);

    if (completedToolCalls.length) {
        message.tool_calls = completedToolCalls;
    }

    const result = {
        id: responseId,
        object: "chat.completion",
        created,
        model: responseModel || resolveModel(model, settings),
        choices: [{
            index: 0,
            message,
            finish_reason: finishReason
        }]
    };

    if (usage) {
        result.usage = usage;
    }

    return result;
}

async function listModels(options = {}) {
    const settings = await Config.get();

    return OpenAICompatible.listModels({
        baseURL: options.baseURL ?? settings.llmBaseUrl,
        apiKey: options.apiKey ?? settings.llmApiKey,
        timeout: options.timeout ?? settings.llmTimeout
    });
}

module.exports = {
    chat,
    stream,
    listModels
};
