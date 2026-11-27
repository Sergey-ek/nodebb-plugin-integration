"use strict";

const crypto = require("crypto");

const Config = require("../config");
const AI = require("../ai");

function tokenMatches(req, expected) {
    const authorization = req.headers.authorization || "";
    const match = authorization.match(/^Bearer\s+([^\s]+)$/i);

    if (!match || typeof expected !== "string" ||
        !/^[a-f0-9]{64}$/i.test(expected)) {
        return false;
    }

    const actual = Buffer.from(match[1]);
    const configured = Buffer.from(expected);

    return actual.length === configured.length &&
        crypto.timingSafeEqual(actual, configured);
}

function unauthorized(res) {
    res.set("WWW-Authenticate", "Bearer");
    res.set("Cache-Control", "no-store");

    return res.status(401).json({
        error: {
            message: "Unauthorized",
            type: "authentication_error"
        }
    });
}

function writeSSE(res, data, abort) {
    try {
        return res.write(`data: ${data}\n\n`);
    } catch (error) {
        abort();
        throw error;
    }
}

function waitForDrain(res, signal) {
    if (signal.aborted || res.destroyed) {
        return Promise.resolve();
    }

    return new Promise((resolve) => {
        const cleanup = () => {
            res.removeListener("drain", onDrain);
            signal.removeEventListener("abort", onAbort);
        };

        const finish = () => {
            cleanup();
            resolve();
        };

        const onDrain = () => finish();
        const onAbort = () => finish();

        res.once("drain", onDrain);
        signal.addEventListener("abort", onAbort, { once: true });

        if (signal.aborted || res.destroyed) {
            finish();
        }
    });
}

exports.auth = async function (req, res, next) {
    try {
        const settings = await Config.get();

        if (!tokenMatches(req, settings.aiApiToken)) {
            return unauthorized(res);
        }

        return next();
    } catch (error) {
        console.error("[Integration] AI API authentication failed:", error);

        return res.status(500).json({
            error: {
                message: "AI API authentication failed",
                type: "server_error"
            }
        });
    }
};

exports.models = async function (req, res) {
    res.set("Cache-Control", "no-store");

    try {
        const result = await AI.LLM.listModels();

        return res.json(result);
    } catch (error) {
        console.error("[Integration] AI model listing failed:", error);

        return res.status(502).json({
            error: {
                message: "Unable to retrieve LLM models",
                type: "server_error"
            }
        });
    }
};

exports.chatCompletions = async function (req, res) {
    const body = req.body;

    if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        !Array.isArray(body.messages) ||
        body.messages.length === 0 ||
        !body.messages.every((message) =>
            message !== null &&
            typeof message === "object" &&
            !Array.isArray(message)
        ) ||
        (body.stream !== undefined && typeof body.stream !== "boolean")
    ) {
        return res.status(400).json({
            error: {
                message: "Invalid chat completion request",
                type: "invalid_request_error"
            }
        });
    }

    if (body.stream !== true) {
        res.set("Cache-Control", "no-store");

        try {
            const result = await AI.LLM.chat(body);

            return res.json(result);
        } catch (error) {
            console.error("[Integration] AI chat completion failed:", error);

            return res.status(502).json({
                error: {
                    message: "LLM request failed",
                    type: "server_error"
                }
            });
        }
    }

    const controller = new AbortController();

    const abort = () => {
        if (!controller.signal.aborted) {
            controller.abort();
        }
    };

    req.on("aborted", abort);

    res.on("close", () => {
        if (!res.writableEnded) {
            abort();
        }
    });

    res.on("error", abort);

    res.status(200);
    res.set({
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no"
    });
    res.flushHeaders();

    try {
        await AI.LLM.stream({
            ...body,
            signal: controller.signal,
            onChunk: async (chunk) => {
                if (controller.signal.aborted || res.destroyed) {
                    return;
                }

                const canContinue = writeSSE(
                    res,
                    JSON.stringify(chunk),
                    abort
                );

                if (!canContinue) {
                    await waitForDrain(res, controller.signal);
                }
            }
        });

        if (!controller.signal.aborted && !res.destroyed) {
            const canContinue = writeSSE(res, "[DONE]", abort);

            if (!canContinue) {
                await waitForDrain(res, controller.signal);
            }

            if (!controller.signal.aborted && !res.destroyed) {
                res.end();
            }
        }
    } catch (error) {
        if (!controller.signal.aborted && !res.destroyed) {
            console.error("[Integration] AI streaming completion failed:", error);

            try {
                const canContinue = writeSSE(
                    res,
                    JSON.stringify({
                        error: {
                            message: "LLM streaming request failed",
                            type: "server_error"
                        }
                    }),
                    abort
                );

                if (!canContinue) {
                    await waitForDrain(res, controller.signal);
                }

                if (!controller.signal.aborted && !res.destroyed) {
                    res.end();
                }
            } catch (writeError) {
                abort();
            }
        }
    }
};
