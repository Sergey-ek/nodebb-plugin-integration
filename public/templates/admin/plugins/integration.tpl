<div class="acp-page-container">

    <h1>
        <i class="fa fa-robot"></i>
        {{tx("integration:menu-admin-title")}}
    </h1>

    <hr />

    <form role="form">

        <h3>{{tx("integration:admin-llm")}}</h3>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-llm-url")}}</label>
            <input class="form-control" name="llmBaseUrl" value="{settings.llmBaseUrl}" />
        </div>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-llm-key")}}</label>
            <div class="input-group">
                <input
                    type="password"
                    class="form-control"
                    name="llmApiKey"
                    autocomplete="new-password"
                    placeholder="{{tx("integration:admin-keep-key")}}"
                />
                <button class="btn btn-outline-secondary" type="button" id="toggleLlmApiKey">
                    {{tx("integration:admin-key-show")}}
                </button>
                <button class="btn btn-outline-secondary" type="button" id="copyLlmApiKey">
                    <i class="fa fa-copy"></i> {{tx("integration:admin-copy")}}
                </button>
            </div>
            <!-- IF settings.llmApiKeyConfigured -->
            <div class="form-text text-success">{{tx("integration:admin-key-configured")}}</div>
            <!-- ELSE -->
            <div class="form-text">{{tx("integration:admin-key-not-configured")}}</div>
            <!-- ENDIF settings.llmApiKeyConfigured -->
        </div>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-llm-model")}}</label>
            <div class="input-group">
                <input class="form-control" name="llmModel" value="{settings.llmModel}" />
                <button class="btn btn-outline-secondary" type="button" id="listLlmModels">
                    {{tx("integration:admin-list-models")}}
                </button>
            </div>
            <div class="form-text" id="llm-model-status"></div>
        </div>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-llm-timeout")}}</label>
            <input class="form-control" type="number" name="llmTimeout"
                value="{settings.llmTimeout}" min="1000" max="600000" />
        </div>

        <hr />

        <h3>{{tx("integration:admin-embeddings")}}</h3>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-embedding-url")}}</label>
            <input class="form-control" name="embeddingBaseUrl"
                value="{settings.embeddingBaseUrl}" />
        </div>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-embedding-key")}}</label>
            <div class="input-group">
                <input type="password" class="form-control" name="embeddingApiKey"
                    autocomplete="new-password"
                    placeholder="{{tx("integration:admin-keep-key")}}" />
                <button class="btn btn-outline-secondary" type="button" id="toggleEmbeddingApiKey">
                    {{tx("integration:admin-key-show")}}
                </button>
                <button class="btn btn-outline-secondary" type="button" id="copyEmbeddingApiKey">
                    <i class="fa fa-copy"></i> {{tx("integration:admin-copy")}}
                </button>
            </div>
            <!-- IF settings.embeddingApiKeyConfigured -->
            <div class="form-text text-success">{{tx("integration:admin-key-configured")}}</div>
            <!-- ELSE -->
            <div class="form-text">{{tx("integration:admin-key-not-configured")}}</div>
            <!-- ENDIF settings.embeddingApiKeyConfigured -->
        </div>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-embedding-model")}}</label>
            <div class="input-group">
                <input class="form-control" name="embeddingModel"
                    value="{settings.embeddingModel}" />
                <button class="btn btn-outline-secondary" type="button" id="listEmbeddingModels">
                    {{tx("integration:admin-embedding-list-models")}}
                </button>
            </div>
            <div class="form-text" id="embedding-model-status"></div>
            <button class="btn btn-outline-primary mt-2" type="button" id="testEmbeddingModel">
                {{tx("integration:admin-embedding-test")}}
            </button>
        </div>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-embedding-dimensions")}}</label>
            <input class="form-control" type="number" name="embeddingTargetDimensions"
                value="{settings.embeddingTargetDimensions}" min="1" />
            <div class="form-text">{{tx("integration:admin-embedding-help")}}</div>
        </div>
        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-bootstrap-retries")}}</label>
            <input class="form-control" type="number" name="bootstrapMaxRetries"
                value="{settings.bootstrapMaxRetries}" min="0" max="5" />
            <div class="form-text">{{tx("integration:admin-bootstrap-retries-help")}}</div>
        </div>
        <div class="mb-3">
            <button class="btn btn-primary" type="button"
                id="startEmbeddingBootstrap">
                {{tx("integration:admin-bootstrap-start")}}
            </button>
            <div class="form-text">
                {{tx("integration:admin-bootstrap-help")}}
            </div>
            <div class="small mt-2" id="embedding-bootstrap-status"
                role="status" aria-live="polite"></div>
        </div>
        <div class="mb-3">
            <div class="small text-muted" id="embedding-migration-info"
                role="status" aria-live="polite">
                {{tx("integration:admin-migration-active")}}
            </div>
            <button class="btn btn-warning mt-2" type="button"
                id="startEmbeddingMigration">
                {{tx("integration:admin-migration-start")}}
            </button>
            <div class="form-text">
                {{tx("integration:admin-migration-help")}}
            </div>
            <div class="small mt-2" id="embedding-migration-status"
                role="status" aria-live="polite"></div>
        </div>

        <div class="mb-3 form-check">
            <input
                class="form-check-input"
                type="checkbox"
                name="embeddingSendDimensions"
                id="embeddingSendDimensions"
                <!-- IF settings.embeddingSendDimensions -->
                checked
                <!-- ENDIF settings.embeddingSendDimensions -->
            />
            <label class="form-check-label" for="embeddingSendDimensions">
                {{tx("integration:admin-embedding-send-dimensions")}}
            </label>
            <div class="form-text">
                {{tx("integration:admin-embedding-send-dimensions-help")}}
            </div>
        </div>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-embedding-timeout")}}</label>
            <input class="form-control" type="number" name="embeddingTimeout"
                value="{settings.embeddingTimeout}" min="1000" max="3600000" />
        </div>

        <hr />

        <h3>{{tx("integration:admin-ai-api")}}</h3>
        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-ai-api-token")}}</label>
            <div class="input-group">
                <input class="form-control" type="text" id="aiApiToken"
                    value="{settings.aiApiToken}" readonly autocomplete="off"
                    spellcheck="false" />
                <button class="btn btn-outline-secondary" type="button" id="copyAiApiToken">
                    <i class="fa fa-copy"></i> {{tx("integration:admin-copy")}}
                </button>
                <button class="btn btn-outline-warning" type="button" id="regenerateAiApiToken">
                    <i class="fa fa-refresh"></i> {{tx("integration:admin-regenerate")}}
                </button>
            </div>
            <div class="form-text">{{tx("integration:admin-ai-api-help")}}</div>
        </div>

        <hr />

        <h3>{{tx("integration:admin-qdrant")}}</h3>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-qdrant-url")}}</label>
            <input
                class="form-control"
                name="qdrantUrl"
                value="{settings.qdrantUrl}"
            />
        </div>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-qdrant-collection")}}</label>
            <input
                class="form-control"
                name="collection"
                value="{settings.collection}"
            />
            <div class="small text-muted mt-2" id="qdrant-indexed-posts"
                role="status" aria-live="polite"></div>
        </div>

        <hr />

        <h3>{{tx("integration:admin-indexing")}}</h3>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-excluded-categories")}}</label>
            <div id="excluded-categories-list"
                class="border rounded p-3"
                style="max-height: 300px; overflow-y: auto">
                <!-- BEGIN categories -->
                <div class="form-check">
                    <input
                        class="form-check-input"
                        type="checkbox"
                        name="excludedCategories"
                        id="excluded-category-{categories.cid}"
                        value="{categories.cid}"
                        <!-- IF categories.selected -->checked<!-- ENDIF categories.selected -->
                    />
                    <label class="form-check-label"
                        for="excluded-category-{categories.cid}">
                        {categories.name}
                    </label>
                </div>
                <!-- END categories -->
            </div>
            <div class="form-text">
                {{tx("integration:admin-excluded-help")}}
            </div>
            <div
                id="excluded-category-indicators"
                class="d-flex flex-wrap gap-2 mt-2"
                aria-live="polite"
            ></div>
        </div>

        <div class="mb-3">
            <button type="button" class="btn btn-warning" id="startFullReindex">
                {{tx("integration:admin-reindex-start")}}
            </button>
            <div class="form-text">
                {{tx("integration:admin-reindex-help")}}
            </div>
            <div
                id="full-reindex-status"
                class="small mt-2"
                role="status"
                aria-live="polite"
            ></div>
        </div>

        <hr />

        <h3>{{tx("integration:admin-metadata-refresh-title")}}</h3>
        <div class="mb-3">
            <button
                type="button"
                class="btn btn-outline-primary"
                id="startMetadataRefresh"
            >
                {{tx("integration:admin-metadata-refresh-start")}}
            </button>
            <div class="form-text">
                {{tx("integration:admin-metadata-refresh-help")}}
            </div>
            <div
                id="metadata-refresh-status"
                class="small mt-2"
                role="status"
                aria-live="polite"
            ></div>
        </div>

        <hr />

        <h3>{{tx("integration:admin-single-post-title")}}</h3>
        <div class="mb-3">
            <label class="form-label" for="singlePostPid">
                {{tx("integration:admin-single-post-pid")}}
            </label>
            <div class="input-group">
                <input class="form-control" type="number" id="singlePostPid"
                    min="1" step="1" inputmode="numeric" />
                <button class="btn btn-primary" type="button" id="startSinglePostIndex">
                    {{tx("integration:admin-single-post-start")}}
                </button>
            </div>
            <div class="form-text">{{tx("integration:admin-single-post-help")}}</div>
            <div class="small mt-2" id="single-post-index-status"
                role="status" aria-live="polite"></div>
        </div>

        <hr />

        <h3>{{tx("integration:admin-mcp-server")}}</h3>

        <div class="form-check mb-3">
            <input
                class="form-check-input"
                type="checkbox"
                name="mcpEnabled"
                id="mcpEnabled"
                <!-- IF settings.mcpEnabled -->checked<!-- ENDIF settings.mcpEnabled -->
            />
            <label class="form-check-label" for="mcpEnabled">
                {{tx("integration:admin-enable-mcp")}}
            </label>
        </div>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-bind-address")}}</label>
            <input
                class="form-control"
                name="mcpHost"
                value="{settings.mcpHost}"
                placeholder="127.0.0.1"
            />
            <div class="form-text">
                {{tx("integration:admin-bind-help")}}
            </div>
        </div>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-http-port")}}</label>
            <input
                class="form-control"
                type="number"
                name="mcpPort"
                value="{settings.mcpPort}"
                min="1"
                max="65535"
            />
        </div>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-nodebb-api-url")}}</label>
            <input
                class="form-control"
                name="mcpNodebbUrl"
                value="{settings.mcpNodebbUrl}"
                placeholder="http://127.0.0.1:4567"
            />
            <div class="form-text">
                {{tx("integration:admin-nodebb-api-help")}}
            </div>
        </div>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-auth-mode")}}</label>
            <select class="form-select" name="authMode">
                <option value="oauth" <!-- IF settings.authModeOauth -->selected<!-- ENDIF settings.authModeOauth -->>
                    {{tx("integration:admin-oauth")}}
                </option>
                <option value="legacy" <!-- IF settings.authModeLegacy -->selected<!-- ENDIF settings.authModeLegacy -->>
                    {{tx("integration:admin-legacy-bearer")}}
                </option>
            </select>
            <div class="form-text">
                {{tx("integration:admin-auth-help")}}
            </div>
        </div>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-bearer-token")}}</label>
            <div class="input-group">
                <input
                    class="form-control"
                    type="text"
                    name="mcpBearerToken"
                    value="{settings.mcpBearerToken}"
                    autocomplete="off"
                    readonly
                    spellcheck="false"
                />
                <button
                    class="btn btn-outline-secondary"
                    type="button"
                    id="copyMcpBearerToken"
                >
                    <i class="fa fa-copy"></i>
                    {{tx("integration:admin-copy")}}
                </button>
                <button
                    class="btn btn-outline-warning"
                    type="button"
                    id="regenerateMcpBearerToken"
                >
                    <i class="fa fa-refresh"></i>
                    {{tx("integration:admin-regenerate")}}
                </button>
            </div>
            <div class="form-text">
                {{tx("integration:admin-token-help")}}
            </div>
        </div>

        <div class="mb-3">
            <label class="form-label">{{tx("integration:admin-service-uid")}}</label>
            <input
                class="form-control"
                type="number"
                name="mcpServiceUid"
                value="{settings.mcpServiceUid}"
                min="1"
            />
            <div class="form-text">
                {{tx("integration:admin-service-uid-help")}}
            </div>
        </div>

        <hr />

        <button id="save" class="btn btn-primary" type="button">
            <i class="fa fa-save"></i>
            {{tx("integration:admin-save")}}
        </button>

    </form>

</div>
