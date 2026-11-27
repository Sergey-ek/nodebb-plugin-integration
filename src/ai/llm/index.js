"use strict";

const OpenAICompatible = require("./openai-compatible");

module.exports = {
    chat: OpenAICompatible.chat,
    stream: OpenAICompatible.stream,
    listModels: OpenAICompatible.listModels
};
