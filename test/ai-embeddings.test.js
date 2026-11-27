"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");

const Embeddings = require("../src/ai/embeddings");

describe("AI embeddings text preparation", () => {
    describe("normalizeText", () => {
        it("returns an empty string for non-string input", () => {
            for (const value of [null, undefined, 123, {}, [], true]) {
                assert.equal(Embeddings.normalizeText(value), "");
            }
        });

        it("removes HTML tags", () => {
            assert.equal(
                Embeddings.normalizeText(
                    "<p>Hello <strong>world</strong></p>"
                ),
                "Hello world"
            );
        });

        it("preserves words split across inline HTML elements", () => {
            assert.equal(
                Embeddings.normalizeText(
                    "hel<strong>lo</strong><em>world</em>"
                ),
                "helloworld"
            );
        });

        it("preserves actual whitespace between adjacent inline elements", () => {
            assert.equal(
                Embeddings.normalizeText(
                    "<span>hello</span> <span>world</span>"
                ),
                "hello world"
            );
        });

        it("decodes supported HTML entities", () => {
            assert.equal(
                Embeddings.normalizeText(
                    "A&nbsp;B &amp; C &lt;tag&gt; &quot;quoted&quot; &#39;text&#39;"
                ),
                "A B & C <tag> \"quoted\" 'text'"
            );
        });

        it("normalizes whitespace and trims the result", () => {
            assert.equal(
                Embeddings.normalizeText(
                    "  First\n\t second   <p> third </p>  "
                ),
                "First second\nthird"
            );
        });

        it("returns an empty string for HTML without text", () => {
            assert.equal(
                Embeddings.normalizeText("<p></p><br><img src='image.png'>"),
                ""
            );
        });

        it("does not modify ordinary text", () => {
            assert.equal(
                Embeddings.normalizeText("A normal forum post."),
                "A normal forum post."
            );
        });
    });

    describe("preparePost", () => {
        it("rejects a missing or invalid post", () => {
            for (const post of [null, undefined, "text", 123]) {
                assert.throws(
                    () => Embeddings.preparePost(post),
                    { name: "TypeError", message: "Post is required" }
                );
            }
        });

        it("returns normalized post content", () => {
            assert.equal(
                Embeddings.preparePost({
                    pid: 10,
                    content: "<p>Hello <strong>world</strong></p>"
                }),
                "Hello world"
            );
        });

        it("returns an empty string for missing or non-string content", () => {
            for (const post of [
                {},
                { content: null },
                { content: 123 },
                { content: "" },
                { content: "<p></p>" }
            ]) {
                assert.equal(Embeddings.preparePost(post), "");
            }
        });

        it("trims content before applying the length limit", () => {
            const content = `  ${"a".repeat(Embeddings.MAX_TEXT_LENGTH)}  `;

            const result = Embeddings.preparePost({ content });

            assert.equal(result.length, Embeddings.MAX_TEXT_LENGTH);
            assert.equal(result, "a".repeat(Embeddings.MAX_TEXT_LENGTH));
        });

        it("limits prepared content to MAX_TEXT_LENGTH", () => {
            const content = "x".repeat(Embeddings.MAX_TEXT_LENGTH + 1000);

            const result = Embeddings.preparePost({ content });

            assert.equal(result.length, Embeddings.MAX_TEXT_LENGTH);
            assert.equal(result, "x".repeat(Embeddings.MAX_TEXT_LENGTH));
        });

        it("does not require post metadata beyond content", () => {
            assert.equal(
                Embeddings.preparePost({ content: "Post without metadata" }),
                "Post without metadata"
            );
        });
    });

    it("exports the expected maximum text length", () => {
        assert.equal(Embeddings.MAX_TEXT_LENGTH, 30000);
    });
});
