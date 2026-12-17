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

                    if (name === "excludedCategories") {
                        values[name] = form
                            .find('input[name="excludedCategories"]:checked')
                            .map(function () {
                                return this.value;
                            })
                            .get();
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

            function readConnection(prefix) {
                const apiKey = form.find(`[name="${prefix}ApiKey"]`).val() || "";
                const options = {
                    baseURL: form.find(`[name="${prefix}BaseUrl"]`).val(),
                    timeout: Number(form.find(`[name="${prefix}Timeout"]`).val())
                };

                // An empty password field means: use the saved key.
                if (apiKey.trim()) {
                    options.apiKey = apiKey;
                }

                return options;
            }

            async function copySecret(field) {
                const value = field.val();

                if (!value) {
                    Alerts.error(await tx("admin-key-empty-copy"));
                    return;
                }

                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        await navigator.clipboard.writeText(value);
                    } else {
                        const temporary = $("<textarea>")
                            .val(value)
                            .css({
                                position: "fixed",
                                opacity: 0,
                                left: "-9999px",
                                top: "0"
                            })
                            .appendTo("body");

                        temporary.trigger("focus").trigger("select");
                        const copied = document.execCommand("copy");
                        temporary.remove();

                        if (!copied) {
                            throw new Error("Clipboard copy failed");
                        }
                    }

                    showStatus(await tx("admin-key-copied"), true);
                } catch (error) {
                    Alerts.error(await tx("admin-copy-error"));
                }
            }

            for (const prefix of ["llm", "embedding"]) {
                const field = form.find(`[name="${prefix}ApiKey"]`);
                const toggle = $(`#toggle${prefix === "llm" ? "Llm" : "Embedding"}ApiKey`);
                const copy = $(`#copy${prefix === "llm" ? "Llm" : "Embedding"}ApiKey`);

                toggle.on("click", async function () {
                    const reveal = field.attr("type") === "password";
                    field.attr("type", reveal ? "text" : "password");
                    toggle.text(await tx(reveal ? "admin-key-hide" : "admin-key-show"));
                });

                copy.on("click", function () {
                    copySecret(field);
                });
            }

            async function loadModels(config) {
                const button = $(config.button);
                const status = $(config.status);

                button.prop("disabled", true);
                status.text("");

                socket.emit(config.event, readConnection(config.prefix),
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
                            id: config.selectId
                        });

                        select.append($("<option>", {
                            value: "",
                            text: await tx("admin-model-select")
                        }));

                        models.forEach(model => {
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
                                form.find(`[name="${config.modelField}"]`).val(this.value);
                            }
                        });
                    }
                );
            }

            $("#listLlmModels").on("click", function () {
                loadModels({
                    button: this,
                    status: "#llm-model-status",
                    event: "plugins.integration.listLlmModels",
                    prefix: "llm",
                    modelField: "llmModel",
                    selectId: "llm-model-options"
                });
            });

            $("#listEmbeddingModels").on("click", function () {
                loadModels({
                    button: this,
                    status: "#embedding-model-status",
                    event: "plugins.integration.listEmbeddingModels",
                    prefix: "embedding",
                    modelField: "embeddingModel",
                    selectId: "embedding-model-options"
                });
            });

            $("#testEmbeddingModel").on("click", function () {
                const button = $(this);
                const status = $("#embedding-model-status");
                const options = readConnection("embedding");

                options.model = form.find('[name="embeddingModel"]').val();
                options.dimensions = Number(
                    form.find('[name="embeddingTargetDimensions"]').val()
                );
                options.sendDimensions = form
                    .find('[name="embeddingSendDimensions"]')
                    .is(":checked");

                button.prop("disabled", true);
                status.text("");

                socket.emit("plugins.integration.testEmbeddingModel", options,
                    async function (error, result) {
                        button.prop("disabled", false);

                        if (error) {
                            status.text(
                                error.message || await tx("admin-embedding-test-error")
                            );
                            return;
                        }

                        status.text(
                            `${await tx("admin-embedding-test-success")}: ` +
                            `${result.dimensions}`
                        );
                    }
                );
            });
            const reindexButton = $("#startFullReindex");
            const reindexStatus = $("#full-reindex-status");
            const migrationButton = $("#startEmbeddingMigration");
            const migrationStatus = $("#embedding-migration-status");
            const migrationInfo = $("#embedding-migration-info");
            const indexedPostsInfo = $("#qdrant-indexed-posts");
            const dimensionsField = form.find('[name="embeddingTargetDimensions"]');
            const bootstrapButton = $("#startEmbeddingBootstrap");
            const bootstrapStatus = $("#embedding-bootstrap-status");
            const metadataRefreshButton = $("#startMetadataRefresh");
            const metadataRefreshStatus = $("#metadata-refresh-status");

            let reindexPollTimer = null;
            let migrationPollTimer = null;
            let bootstrapPollTimer = null;
            let metadataRefreshPollTimer = null;
            let migrationInfoPollTimer = null;
            let reindexRunning = false;
            let migrationRunning = false;
            let bootstrapRunning = false;
            let metadataRefreshRunning = false;
            let singlePostRunning = false;
            let qdrantAvailable = false;

            function updateActionButtons() {
                const operationRunning =
                    reindexRunning ||
                    migrationRunning ||
                    bootstrapRunning ||
                    metadataRefreshRunning ||
                    singlePostRunning;

                reindexButton.prop("disabled", operationRunning);
                migrationButton.prop(
                    "disabled",
                    !qdrantAvailable || operationRunning
                );
                bootstrapButton.prop(
                    "disabled",
                    !qdrantAvailable || operationRunning
                );
                metadataRefreshButton.prop(
                    "disabled",
                    !qdrantAvailable || operationRunning
                );
                $("#startSinglePostIndex").prop("disabled", operationRunning);
            }

            const excludedCategoriesInputs =
                form.find('input[name="excludedCategories"]');
            const excludedCategoryIndicators =
                $("#excluded-category-indicators");

            function renderExcludedCategoryIndicators() {
                excludedCategoryIndicators.empty();

                excludedCategoriesInputs.filter(":checked").each(function () {
                    const input = $(this);
                    const label = form.find(
                        `label[for="${input.attr("id")}"]`
                    ).text().trim();

                    const chip = $("<span>", {
                        class: "badge bg-light text-dark border d-inline-flex align-items-center gap-1"
                    });

                    chip.append($("<span>").text(label));
                    chip.append($("<span>", {
                        class: "text-danger fw-bold",
                        text: "×",
                        "aria-label": "excluded"
                    }));

                    excludedCategoryIndicators.append(chip);
                });
            }

            excludedCategoriesInputs.on(
                "change",
                renderExcludedCategoryIndicators
            );
            renderExcludedCategoryIndicators();

            async function renderReindexStatus(result) {
                if (!result) {
                    return;
                }

                reindexRunning = result.status === "running";
                updateActionButtons();

                let message;

                if (reindexRunning) {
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

                reindexPollTimer = setTimeout(refreshReindexStatus, 1500);
            }

            function refreshReindexStatus() {
                socket.emit(
                    "plugins.integration.getFullReindexStatus",
                    {},
                    async function (error, result) {
                        if (error) {
                            reindexStatus.text(
                                error.message ||
                                await tx("admin-reindex-status-error")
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
                if (reindexRunning || migrationRunning || bootstrapRunning) {
                    return;
                }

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
                            reindexRunning = false;
                            updateActionButtons();
                            reindexStatus.text(
                                error.message ||
                                await tx("admin-reindex-start-error")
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

            async function renderMigrationInfo(result) {
                if (!result) {
                    return;
                }

                qdrantAvailable = result.qdrantAvailable === true;

                const collection = result.collection || "—";
                const dimension = result.dimensions || 1536;

                let message =
                    `${await tx("admin-migration-active")}: ` +
                    `${collection} · ${dimension}`;

                if (!result.qdrantAvailable) {
                    message += "\n" +
                        await tx("admin-migration-qdrant-unavailable");

                    if (result.warning) {
                        message += ` (${result.warning})`;
                    }
                } else if (!result.collectionExists) {
                    message += "\n" +
                        await tx("admin-migration-no-collection");
                } else if (result.source === "qdrant") {
                    message += " (Qdrant)";
                }

                migrationInfo.text(message);

                if (!result.qdrantAvailable) {
                    indexedPostsInfo.text(
                        await tx("admin-migration-qdrant-unavailable")
                    );
                } else if (!result.collectionExists) {
                    indexedPostsInfo.text(
                        await tx("admin-migration-no-collection")
                    );
                } else if (Number.isSafeInteger(result.indexedPosts)) {
                    indexedPostsInfo.text(
                        `${await tx("admin-reindex-indexed")}: ` +
                        result.indexedPosts.toLocaleString()
                    );
                } else {
                    indexedPostsInfo.text(
                        await tx("admin-migration-status-error")
                    );
                }

                updateActionButtons();
            }

            function scheduleMigrationInfoPoll() {
                if (migrationInfoPollTimer) {
                    clearTimeout(migrationInfoPollTimer);
                }

                migrationInfoPollTimer = setTimeout(
                    refreshMigrationInfo,
                    15000
                );
            }

            function refreshMigrationInfo() {
                socket.emit(
                    "plugins.integration.getEmbeddingMigrationInfo",
                    {},
                    async function (error, result) {
                        if (error) {
                            qdrantAvailable = false;
                            migrationInfo.text(
                                error.message ||
                                await tx("admin-migration-status-error")
                            );
                            indexedPostsInfo.text(
                                await tx("admin-migration-status-error")
                            );
                            updateActionButtons();
                            scheduleMigrationInfoPoll();
                            return;
                        }

                        await renderMigrationInfo(result);
                        scheduleMigrationInfoPoll();
                    }
                );
            }

            async function renderMigrationStatus(result) {
                if (!result) {
                    return;
                }

                migrationRunning = result.status === "running";
                updateActionButtons();

                let message;

                if (migrationRunning) {
                    message = await tx("admin-migration-running");
                } else if (result.status === "completed") {
                    message = await tx("admin-migration-completed");
                } else if (result.status === "completed_with_cleanup_warning") {
                    message = await tx("admin-migration-cleanup-warning");
                } else if (
                    result.status === "failed" ||
                    result.status === "failed_rollback"
                ) {
                    message = await tx("admin-migration-failed");
                } else {
                    message = "";
                }

                const progress = [
                    result.phase || "—",
                    `${result.processed || 0}/${result.total || 0}`,
                    `${await tx("admin-reindex-indexed")}: ${result.indexed || 0}`,
                    `${await tx("admin-reindex-skipped")}: ${result.skipped || 0}`,
                    `${await tx("admin-reindex-errors")}: ${result.failed || 0}`,
                    `${await tx("admin-migration-replayed")}: ${result.replayed || 0}`
                ].join(" · ");

                migrationStatus.text(
                    message +
                    (result.status === "idle" ? "" : " — " + progress)
                );

                if (result.lastError) {
                    migrationStatus.append(
                        $("<div>", {
                            class: "text-danger mt-1",
                            text: result.lastError
                        })
                    );
                }

                if (result.cleanupWarning) {
                    migrationStatus.append(
                        $("<div>", {
                            class: "text-warning mt-1",
                            text: result.cleanupWarning
                        })
                    );
                }

                if (
                    result.status === "completed" ||
                    result.status === "completed_with_cleanup_warning" ||
                    result.status === "failed" ||
                    result.status === "failed_rollback"
                ) {
                    refreshMigrationInfo();
                }
            }

            function scheduleMigrationPoll() {
                if (migrationPollTimer) {
                    clearTimeout(migrationPollTimer);
                }

                migrationPollTimer = setTimeout(refreshMigrationStatus, 1500);
            }

            function refreshMigrationStatus() {
                socket.emit(
                    "plugins.integration.getEmbeddingMigrationStatus",
                    {},
                    async function (error, result) {
                        if (error) {
                            migrationStatus.text(
                                error.message ||
                                await tx("admin-migration-status-error")
                            );
                            return;
                        }

                        await renderMigrationStatus(result);

                        if (result && result.status === "running") {
                            scheduleMigrationPoll();
                        }
                    }
                );
            }

            migrationButton.on("click", async function () {
                if (
                    migrationRunning ||
                    reindexRunning ||
                    bootstrapRunning ||
                    !qdrantAvailable
                ) {
                    return;
                }

                const dimensions = Number(dimensionsField.val());

                if (!Number.isSafeInteger(dimensions) || dimensions < 1) {
                    migrationStatus.text(
                        await tx("admin-migration-start-error") +
                        ": invalid dimensions"
                    );
                    return;
                }

                if (!window.confirm(await tx("admin-migration-confirm"))) {
                    return;
                }

                migrationButton.prop("disabled", true);
                migrationStatus.text(await tx("admin-migration-starting"));

                socket.emit(
                    "plugins.integration.startEmbeddingMigration",
                    { dimensions },
                    async function (error, result) {
                        if (error) {
                            migrationRunning = false;
                            updateActionButtons();
                            migrationStatus.text(
                                error.message ||
                                await tx("admin-migration-start-error")
                            );
                            return;
                        }

                        await renderMigrationStatus(result);

                        if (result && result.status === "running") {
                            scheduleMigrationPoll();
                        }
                    }
                );
            });

            async function renderBootstrapStatus(result) {
                if (!result) {
                    return;
                }

                const wasBootstrapRunning = bootstrapRunning;
                bootstrapRunning = result.status === "running";
                updateActionButtons();

                if (wasBootstrapRunning && !bootstrapRunning) {
                    refreshMigrationInfo();
                }

                let message;

                if (bootstrapRunning) {
                    message = await tx("admin-bootstrap-running");
                } else if (result.status === "completed") {
                    message = await tx("admin-bootstrap-completed");
                } else if (result.status === "completed_with_errors") {
                    message = await tx("admin-bootstrap-completed-errors");
                } else if (
                    result.status === "failed" ||
                    result.status === "failed_rollback"
                ) {
                    message = await tx("admin-bootstrap-failed");
                } else {
                    message = await tx("admin-bootstrap-idle");
                }

                const progress = [
                    `${await tx("admin-bootstrap-processed")}: ${result.processed || 0}/${result.total || 0}`,
                    `${await tx("admin-reindex-indexed")}: ${result.indexed || 0}`,
                    `${await tx("admin-reindex-skipped")}: ${result.skipped || 0}`,
                    `${await tx("admin-reindex-errors")}: ${result.failed || 0}`,
                    `${await tx("admin-bootstrap-attempts")}: ${result.attempts || 0}`,
                    `${await tx("admin-migration-replayed")}: ${result.replayed || 0}`
                ].join(" · ");

                bootstrapStatus.empty().append(
                    $("<div>", {
                        text: message +
                            (result.status === "idle" ? "" : " — " + progress)
                    })
                );

                if (result.phase) {
                    bootstrapStatus.append(
                        $("<div>", {
                            class: "text-muted mt-1",
                            text: `${await tx("admin-bootstrap-phase")}: ${result.phase}`
                        })
                    );
                }

                if (result.currentPid) {
                    bootstrapStatus.append(
                        $("<div>", {
                            class: "text-muted",
                            text: `${await tx("admin-bootstrap-current-post")}: ` +
                                `${result.currentPid} (${result.currentStage || "—"})`
                        })
                    );
                }

                if (result.newCollection) {
                    bootstrapStatus.append(
                        $("<div>", {
                            class: "mt-1",
                            text: `${await tx("admin-bootstrap-new-collection")}: ` +
                                `${result.newCollection}`
                        })
                    );
                }

                if (result.oldCollection) {
                    bootstrapStatus.append(
                        $("<div>", {
                            class: "text-muted",
                            text: `${await tx("admin-bootstrap-old-collection")}: ` +
                                `${result.oldCollection}`
                        })
                    );
                }

                if (result.oldDimensions || result.newDimensions) {
                    bootstrapStatus.append(
                        $("<div>", {
                            class: "text-muted",
                            text: `${await tx("admin-bootstrap-dimensions")}: ` +
                                `${result.oldDimensions || "—"} → ` +
                                `${result.newDimensions || "—"}`
                        })
                    );
                }

                if (Array.isArray(result.errors) && result.errors.length) {
                    bootstrapStatus.append(
                        $("<div>", {
                            class: "text-danger mt-2",
                            text: await tx("admin-bootstrap-error-list")
                        })
                    );

                    const attemptsLabel = await tx("admin-bootstrap-attempts");

                    result.errors.forEach(error => {
                        const details = [
                            error.pid ? `PID ${error.pid}` : null,
                            error.stage || null,
                            error.attempts
                                ? `${error.attempts} ${attemptsLabel}`
                                : null,
                            error.message || null
                        ].filter(Boolean).join(" — ");

                        bootstrapStatus.append(
                            $("<div>", {
                                class: "text-danger small",
                                text: details
                            })
                        );
                    });
                }

                if (result.lastError && !result.errors?.length) {
                    bootstrapStatus.append(
                        $("<div>", {
                            class: "text-danger mt-1",
                            text: result.lastError
                        })
                    );
                }

                if (result.cleanupWarning) {
                    bootstrapStatus.append(
                        $("<div>", {
                            class: "text-warning mt-1",
                            text: result.cleanupWarning
                        })
                    );
                }
            }

            function scheduleBootstrapPoll() {
                if (bootstrapPollTimer) {
                    clearTimeout(bootstrapPollTimer);
                }

                bootstrapPollTimer = setTimeout(refreshBootstrapStatus, 1500);
            }

            function refreshBootstrapStatus() {
                socket.emit(
                    "plugins.integration.getEmbeddingBootstrapStatus",
                    {},
                    async function (error, result) {
                        if (error) {
                            bootstrapStatus.text(
                                error.message ||
                                await tx("admin-bootstrap-status-error")
                            );

                            if (bootstrapRunning) {
                                scheduleBootstrapPoll();
                            }

                            return;
                        }

                        await renderBootstrapStatus(result);

                        if (result && result.status === "running") {
                            scheduleBootstrapPoll();
                        }
                    }
                );
            }

            async function renderMetadataRefreshStatus(result) {
                if (!result) {
                    return;
                }

                metadataRefreshRunning = result.status === "running";
                updateActionButtons();

                const lines = [];

                if (result.status === "running") {
                    lines.push(await tx("admin-metadata-refresh-running"));
                } else if (result.status === "completed") {
                    lines.push(await tx("admin-metadata-refresh-completed"));
                } else if (result.status === "completed_with_errors") {
                    lines.push(await tx("admin-metadata-refresh-completed-errors"));
                } else if (result.status === "failed") {
                    lines.push(await tx("admin-metadata-refresh-failed"));
                } else {
                    lines.push(await tx("admin-metadata-refresh-idle"));
                }

                lines.push(
                    `${await tx("admin-metadata-refresh-progress")}: ` +
                    `${result.processed || 0} / ${result.total || 0}`
                );
                lines.push(
                    `${await tx("admin-metadata-refresh-updated")}: ${result.updated || 0}`
                );
                lines.push(
                    `${await tx("admin-metadata-refresh-skipped")}: ${result.skipped || 0}`
                );
                lines.push(
                    `${await tx("admin-metadata-refresh-failed-count")}: ${result.failed || 0}`
                );

                if (result.currentPid) {
                    lines.push(
                        `${await tx("admin-metadata-refresh-current-post")}: ` +
                        `PID ${result.currentPid} (${result.currentStage || "—"})`
                    );
                }

                if (result.collection) {
                    lines.push(
                        `${await tx("admin-metadata-refresh-collection")}: ${result.collection}`
                    );
                }

                if (result.lastError) {
                    lines.push(result.lastError);
                }

                metadataRefreshStatus.empty().text(lines.join("\n"));

                if (Array.isArray(result.errors) && result.errors.length) {
                    metadataRefreshStatus.append(
                        $("<div>", {
                            class: "text-danger mt-2",
                            text: await tx("admin-metadata-refresh-errors")
                        })
                    );

                    result.errors.forEach(error => {
                        const details = [
                            error.pid ? `PID ${error.pid}` : null,
                            error.stage || null,
                            error.message || null
                        ].filter(Boolean).join(" — ");

                        metadataRefreshStatus.append(
                            $("<div>", {
                                class: "text-danger small",
                                text: details
                            })
                        );
                    });
                }
            }

            function scheduleMetadataRefreshPoll() {
                if (metadataRefreshPollTimer) {
                    clearTimeout(metadataRefreshPollTimer);
                }

                metadataRefreshPollTimer = setTimeout(
                    refreshMetadataRefreshStatus,
                    1200
                );
            }

            function refreshMetadataRefreshStatus() {
                socket.emit(
                    "plugins.integration.getMetadataRefreshStatus",
                    {},
                    async function (error, result) {
                        if (error) {
                            metadataRefreshStatus.text(
                                error.message ||
                                await tx("admin-metadata-refresh-status-error")
                            );

                            if (metadataRefreshRunning) {
                                scheduleMetadataRefreshPoll();
                            }

                            return;
                        }

                        await renderMetadataRefreshStatus(result);

                        if (result && result.status === "running") {
                            scheduleMetadataRefreshPoll();
                        }
                    }
                );
            }

            const singlePostButton = $("#startSinglePostIndex");
            const singlePostPid = $("#singlePostPid");
            const singlePostStatus = $("#single-post-index-status");
            let singlePostPollTimer = null;

            async function renderSinglePostStatus(result) {
                if (!result) {
                    return;
                }

                singlePostRunning = result.status === "running";
                updateActionButtons();

                const lines = [];
                if (result.status === "running") {
                    lines.push(`${await tx("admin-single-post-running")} — PID ${result.pid}, stage: ${result.stage || "starting"}`);
                } else if (result.status === "completed") {
                    lines.push(`${await tx("admin-single-post-completed")} — PID ${result.pid}`);
                } else if (result.status === "skipped") {
                    lines.push(`${await tx("admin-single-post-skipped")} — PID ${result.pid}: ${result.message || ""}`);
                } else if (result.status === "failed") {
                    lines.push(`${await tx("admin-single-post-failed")} — PID ${result.pid}`);
                }

                if (result.message && result.status !== "skipped") {
                    lines.push(result.message);
                }
                if (result.error) {
                    lines.push(`${await tx("admin-single-post-error")}: ${result.error}`);
                }
                if (result.errorDetails) {
                    const d = result.errorDetails;
                    lines.push([
                        d.stage ? `Stage: ${d.stage}` : null,
                        d.originalMessage ? `Details: ${d.originalMessage}` : null,
                        d.causeMessage && d.causeMessage !== d.originalMessage
                            ? `Cause: ${d.causeMessage}` : null
                    ].filter(Boolean).join(" · "));
                }
                if (Number.isFinite(result.durationMs)) {
                    lines.push(`Duration: ${result.durationMs} ms`);
                }
                singlePostStatus.text(lines.join("\n"));
            }

            function scheduleSinglePostPoll() {
                if (singlePostPollTimer) {
                    clearTimeout(singlePostPollTimer);
                }
                singlePostPollTimer = setTimeout(refreshSinglePostStatus, 1200);
            }

            function refreshSinglePostStatus() {
                socket.emit("plugins.integration.getSinglePostIndexStatus", {},
                    async function (error, result) {
                        if (error) {
                            singlePostStatus.text(error.message || await tx("admin-single-post-status-error"));
                            return;
                        }
                        await renderSinglePostStatus(result);
                        if (result && result.status === "running") {
                            scheduleSinglePostPoll();
                        }
                    }
                );
            }

            singlePostButton.on("click", async function () {
                const pid = Number(singlePostPid.val());
                if (!Number.isSafeInteger(pid) || pid <= 0) {
                    singlePostStatus.text(await tx("admin-single-post-invalid-pid"));
                    return;
                }
                if (singlePostRunning || reindexRunning || migrationRunning || bootstrapRunning) {
                    return;
                }
                singlePostButton.prop("disabled", true);
                singlePostStatus.text(await tx("admin-single-post-starting"));

                socket.emit("plugins.integration.startSinglePostIndex", { pid },
                    async function (error, result) {
                        if (error) {
                            singlePostRunning = false;
                            updateActionButtons();
                            singlePostStatus.text(error.message || await tx("admin-single-post-start-error"));
                            return;
                        }
                        await renderSinglePostStatus(result);
                        if (result && result.status === "running") {
                            scheduleSinglePostPoll();
                        }
                    }
                );
            });

            metadataRefreshButton.on("click", async function () {
                if (
                    metadataRefreshRunning ||
                    migrationRunning ||
                    reindexRunning ||
                    bootstrapRunning ||
                    singlePostRunning ||
                    !qdrantAvailable
                ) {
                    return;
                }

                if (!window.confirm(
                    await tx("admin-metadata-refresh-confirm")
                )) {
                    return;
                }

                metadataRefreshButton.prop("disabled", true);
                metadataRefreshStatus.text(
                    await tx("admin-metadata-refresh-starting")
                );

                socket.emit(
                    "plugins.integration.startMetadataRefresh",
                    {},
                    async function (error, result) {
                        if (error) {
                            metadataRefreshRunning = false;
                            updateActionButtons();
                            metadataRefreshStatus.text(
                                error.message ||
                                await tx("admin-metadata-refresh-start-error")
                            );
                            return;
                        }

                        await renderMetadataRefreshStatus(result);

                        if (result && result.status === "running") {
                            scheduleMetadataRefreshPoll();
                        }
                    }
                );
            });

            bootstrapButton.on("click", async function () {
                if (
                    bootstrapRunning ||
                    migrationRunning ||
                    reindexRunning ||
                    !qdrantAvailable
                ) {
                    return;
                }

                if (!window.confirm(await tx("admin-bootstrap-confirm"))) {
                    return;
                }

                bootstrapButton.prop("disabled", true);
                bootstrapStatus.text(await tx("admin-bootstrap-starting"));

                socket.emit(
                    "plugins.integration.startEmbeddingBootstrap",
                    {},
                    async function (error, result) {
                        if (error) {
                            bootstrapRunning = false;
                            updateActionButtons();
                            bootstrapStatus.text(
                                error.message ||
                                await tx("admin-bootstrap-start-error")
                            );
                            return;
                        }

                        await renderBootstrapStatus(result);

                        if (result && result.status === "running") {
                            scheduleBootstrapPoll();
                        }
                    }
                );
            });

            refreshMigrationInfo();
            refreshMigrationStatus();
            refreshReindexStatus();
            refreshBootstrapStatus();
            refreshMetadataRefreshStatus();
            refreshSinglePostStatus();
        };

        return ACP;
    }
);
