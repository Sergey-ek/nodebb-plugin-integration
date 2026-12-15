"use strict";

const parse5 = require("parse5");
const OpenAICompatible = require("./embeddings/openai-compatible");

const MAX_TEXT_LENGTH = 32767;

const SKIP_TAGS = new Set([
    "script",
    "style",
    "iframe",
    "frame",
    "frameset",
    "object",
    "embed",
    "template",
    "noscript",
    "svg",
    "math",
    "canvas"
]);

const BLOCK_TAGS = new Set([
    "address",
    "article",
    "aside",
    "blockquote",
    "br",
    "dd",
    "div",
    "dl",
    "dt",
    "fieldset",
    "figcaption",
    "figure",
    "footer",
    "form",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "header",
    "hr",
    "li",
    "main",
    "nav",
    "ol",
    "p",
    "pre",
    "section",
    "table",
    "tbody",
    "td",
    "tfoot",
    "th",
    "thead",
    "tr",
    "ul"
]);

function normalizeText(value) {
    if (typeof value !== "string") {
        return "";
    }

    const fragment = parse5.parseFragment(value);
    const segments = [];

    function append(text, preserve = false) {
        if (!text) return;

        const previous = segments[segments.length - 1];

        if (previous && previous.type === "text" &&
            previous.preserve === preserve) {
            previous.text += text;
        } else {
            segments.push({ type: "text", text, preserve });
        }
    }

    function separator() {
        if (segments[segments.length - 1]?.type !== "block") {
            segments.push({ type: "block" });
        }
    }

    function walk(node, inCode = false) {
        if (node.nodeName === "#text") {
            append(node.value, inCode);
            return;
        }

        if (!node.childNodes) return;

        const tag = node.tagName;
        const isElement = typeof tag === "string";

        if (isElement && SKIP_TAGS.has(tag)) return;

        const block = isElement && BLOCK_TAGS.has(tag);
        const code = inCode || tag === "pre" || tag === "code";

        if (block) separator();

        for (const child of node.childNodes) {
            walk(child, code);
        }

        if (block) separator();
    }

    walk(fragment);

    let result = "";

    for (const segment of segments) {
        if (segment.type === "text") {
            let text = segment.preserve
                ? segment.text.replace(/\r\n?/g, "\n")
                : segment.text.replace(/\s+/g, " ");

            if (!segment.preserve && result.endsWith("\n")) {
                text = text.replace(/^[ \t]+/, "");
            }

            result += text;
        } else {
            result += "\n";
        }
    }

    return result
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}
function preparePost(post) {
    if (!post || typeof post !== "object" || Array.isArray(post)) {
        throw new TypeError("Post is required");
    }

    const content = normalizeText(post.content);

    if (!content) {
        return "";
    }

    return Array.from(content)
        .slice(0, MAX_TEXT_LENGTH)
        .join("");
}

async function create(text, options = {}) {
    return OpenAICompatible.createEmbedding(text, options);
}

module.exports = {
    normalizeText,
    preparePost,
    create,
    listModels: OpenAICompatible.listModels,
    testModel: OpenAICompatible.testModel,
    MAX_TEXT_LENGTH
};
