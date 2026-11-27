"use strict";

define(
    "admin/plugins/integration",
    ["alerts", "translator"],
    function (Alerts, translator) {
        const ACP = {};

        function tx(key) {
            return translator.translate(
                `[[integration:${key}]]`
            );
        }

        ACP.init = function () {
            const container = $(".acp-page-container");
            const form = container.find("form");
            const saveButton = $("#save");
            const tokenField = form.find('[name="mcpBearerToken"]');

            function showStatus(message, success) {
                container.find(".integration-save-status").remove();

                $("<div>", {
                    class: "alert " + (
                        success ? "alert-success" : "alert-danger"
                    ) + " integration-save-status",
                    text: message
                }).insertBefore(form);
            }

            saveButton.on("click", function () {
                const values = {};

                form.find("[name]").each(function () {
                    const field = $(this);
                    const name = field.attr("name");

                    if (field.is("select[multiple]")) {
                        values[name] = field.val() || [];
                    } else if (field.is(":checkbox")) {
                        values[name] = field.is(":checked");
                    } else if (field.attr("type") === "number") {
                        values[name] = Number(field.val());
                    } else {
                        values[name] = field.val();
                    }
                });

                for (const key of ["llmApiKey", "embeddingApiKey"]) {
                    if (!values[key] || !values[key].trim()) {
                        delete values[key];
                    }
                }

                // Tokens are managed by dedicated privileged actions.
                delete values.aiApiToken;

                saveButton.prop("disabled", true);

                socket.emit(
                    "plugins.integration.save",
                    values,
                    async function (error, result) {
                        saveButton.prop("disabled", false);

                        if (error) {
                            Alerts.error(
                                error.message || await tx("admin-error-save")
                            );
                            return;
                        }

                        if (result && result.mcpBearerToken) {
                            tokenField.val(result.mcpBearerToken);
                        }

                        form.find('[name="llmApiKey"], [name="embeddingApiKey"]').val("");
                        showStatus(await tx("admin-saved"), true);
                    }
                );
            });

            $("#copyMcpBearerToken").on("click", async function () {
                const token = tokenField.val();

                if (!token) {
                    Alerts.error(await tx("admin-no-token"));
                    return;
                }

                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        await navigator.clipboard.writeText(token);
                    } else {
                        tokenField.trigger("focus").trigger("select");
                        if (!document.execCommand("copy")) {
                            throw new Error("Clipboard copy failed");
                        }
                    }

                    showStatus(await tx("admin-token-copied"), true);
                } catch (error) {
                    Alerts.error(await tx("admin-copy-error"));
                }
            });

            $("#regenerateMcpBearerToken").on(
                "click",
                async function () {
                    const confirmed = window.confirm(
                        await tx("admin-confirm-regenerate")
                    );

                    if (!confirmed) {
                        return;
                    }

                    const button = $(this);
                    button.prop("disabled", true);

                    socket.emit(
                        "plugins.integration.regenerateBearerToken",
                        {},
                        async function (error, result) {
                            button.prop("disabled", false);

                            if (error) {
                                Alerts.error(
                                    error.message ||
                                    await tx("admin-error-regenerate")
                                );
                                return;
                            }

                            if (result && result.mcpBearerToken) {
                                tokenField.val(result.mcpBearerToken);
                                showStatus(
                                    await tx("admin-token-generated"),
                                    true
                                );
                            } else {
                                Alerts.error(
                                    await tx("admin-token-missing")
                                );
                            }
                        }
                    );
                }
            );

            const aiTokenField = $("#aiApiToken");

            $("#copyAiApiToken").on("click", async function () {
                const token = aiTokenField.val();

                if (!token) {
                    Alerts.error(await tx("admin-no-token"));
                    return;
                }

                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        await navigator.clipboard.writeText(token);
                    } else {
                        aiTokenField.trigger("focus").trigger("select");
                        if (!document.execCommand("copy")) {
                            throw new Error("Clipboard copy failed");
                        }
                    }
                    showStatus(await tx("admin-ai-token-copied"), true);
                } catch (error) {
                    Alerts.error(await tx("admin-copy-error"));
                }
            });

            $("#regenerateAiApiToken").on("click", async function () {
                if (!window.confirm(await tx("admin-ai-confirm-regenerate"))) {
                    return;
                }

                const button = $(this);
                button.prop("disabled", true);

                socket.emit("plugins.integration.regenerateAiApiToken", {},
                    async function (error, result) {
                        button.prop("disabled", false);

                        if (error) {
                            Alerts.error(error.message || await tx("admin-ai-error-regenerate"));
                            return;
                        }

                        if (result && result.aiApiToken) {
                            aiTokenField.val(result.aiApiToken);
                            showStatus(await tx("admin-ai-token-generated"), true);
                        } else {
                            Alerts.error(await tx("admin-token-missing"));
                        }
                    }
                );
            });

            $("#listLlmModels").on("click", function () {
                const button = $(this);
                const status = $("#llm-model-status");
                button.prop("disabled", true);
                status.text("");

                socket.emit("plugins.integration.listLlmModels", {},
                    async function (error, result) {
                        button.prop("disabled", false);

                        if (error) {
                            status.text(error.message || await tx("admin-model-list-error"));
                            return;
                        }

                        const models = Array.isArray(result?.data) ? result.data : [];
                        if (!models.length) {
                            status.text(await tx("admin-model-list-empty"));
                            return;
                        }

                        const select = $("<select>", {
                            class: "form-select mt-2",
                            id: "llm-model-options"
                        });
                        select.append($("<option>", {
                            value: "",
                            text: await tx("admin-model-select")
                        }));

                        models.forEach((model) => {
                            if (model && typeof model.id === "string") {
                                select.append($("<option>", {
                                    value: model.id,
                                    text: model.id
                                }));
                            }
                        });

                        status.empty().append(select);
                        select.on("change", function () {
                            if (this.value) {
                                form.find('[name="llmModel"]').val(this.value);
                            }
                        });
                    }
                );
            });
            const reindexButton = $("#startFullReindex");
            const reindexStatus = $("#full-reindex-status");
            let reindexPollTimer = null;

            async function renderReindexStatus(result) {
                if (!result) {
                    return;
                }

                const running = result.status === "running";
                reindexButton.prop("disabled", running);

                let message;

                if (running) {
                    message = await tx("admin-reindex-running");
                } else if (result.status === "completed") {
                    message = await tx("admin-reindex-completed");
                } else if (result.status === "completed_with_errors") {
                    message = await tx("admin-reindex-completed-errors");
                } else if (result.status === "failed") {
                    message = await tx("admin-reindex-failed");
                } else {
                    message = await tx("admin-reindex-idle");
                }

                const progress = [
                    `${result.processed || 0}/${result.total || 0}`,
                    `${await tx("admin-reindex-indexed")}: ${result.indexed || 0}`,
                    `${await tx("admin-reindex-skipped")}: ${result.skipped || 0}`,
                    `${await tx("admin-reindex-errors")}: ${result.failed || 0}`,
                    `${await tx("admin-reindex-deleted")}: ${result.cleanupDeleted || 0}`
                ].join(" · ");

                reindexStatus.text(
                    message + (result.status === "idle" ? "" : " — " + progress)
                );

                if (result.lastError) {
                    reindexStatus.append(
                        $("<div>", {
                            class: "text-danger mt-1",
                            text: result.lastError
                        })
                    );
                }
            }

            function scheduleReindexPoll() {
                if (reindexPollTimer) {
                    clearTimeout(reindexPollTimer);
                }

                reindexPollTimer = setTimeout(
                    refreshReindexStatus,
                    1500
                );
            }

            function refreshReindexStatus() {
                socket.emit(
                    "plugins.integration.getFullReindexStatus",
                    {},
                    async function (error, result) {
                        if (error) {
                            reindexStatus.text(
                                error.message || await tx("admin-reindex-status-error")
                            );
                            return;
                        }

                        await renderReindexStatus(result);

                        if (result && result.status === "running") {
                            scheduleReindexPoll();
                        }
                    }
                );
            }

            reindexButton.on("click", async function () {
                if (!window.confirm(await tx("admin-reindex-confirm"))) {
                    return;
                }

                reindexButton.prop("disabled", true);
                reindexStatus.text(await tx("admin-reindex-starting"));

                socket.emit(
                    "plugins.integration.startFullReindex",
                    {},
                    async function (error, result) {
                        if (error) {
                            reindexButton.prop("disabled", false);
                            reindexStatus.text(
                                error.message || await tx("admin-reindex-start-error")
                            );
                            return;
                        }

                        await renderReindexStatus(result);

                        if (result && result.status === "running") {
                            scheduleReindexPoll();
                        }
                    }
                );
            });

            refreshReindexStatus();
        };

        return ACP;
    }
);
