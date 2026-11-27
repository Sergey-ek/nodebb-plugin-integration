"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();
const ClientFingerprint = require("../src/oauth/client-fingerprint");

function createResponse() {
    return {
        headers: {},
        statusCode: 200,
        body: null,
        redirectCode: null,
        redirectUrl: null,
        renderedView: null,
        renderedData: null,

        set(name, value) {
            this.headers[name] = value;
            return this;
        },

        status(code) {
            this.statusCode = code;
            return this;
        },

        json(value) {
            this.body = value;
            return this;
        },

        render(view, data) {
            this.renderedView = view;
            this.renderedData = data;
            return this;
        },

        redirect(code, url) {
            this.redirectCode = code;
            this.redirectUrl = url;
            return this;
        }
    };
}

function createBrowserRequest(overrides = {}) {
    return {
        url: "/oauth/authorize?" + new URLSearchParams({
            client_id: "https://client.example.com/metadata.json",
            redirect_uri: "http://127.0.0.1:3344/callback",
            response_type: "code",
            code_challenge: "A".repeat(43),
            code_challenge_method: "S256",
            state: "test-state"
        }).toString(),
        sessionID: "test-browser-session",
        headers: {},
        user: { uid: 42 },
        uid: 42,
        loggedIn: true,
        session: {
            passport: { user: 42 }
        },
        ...overrides
    };
}

function createConsentTransaction(overrides = {}) {
    const metadata = {
        clientId: "https://client.example.com/metadata.json",
        clientName: "Test MCP Client",
        redirectUris: ["http://127.0.0.1:3344/callback"],
        grantTypes: ["authorization_code", "refresh_token"],
        responseTypes: ["code"],
        tokenEndpointAuthMethod: "none"
    };

    return {
        uid: 42,
        clientId: metadata.clientId,
        clientName: metadata.clientName,
        metadataFingerprint: ClientFingerprint.createClientFingerprint(metadata),
        sessionBindingHash: crypto.createHash("sha256")
            .update("test-browser-session", "utf8")
            .digest("hex"),
        redirectUri: "http://127.0.0.1:3344/callback",
        state: "test-state",
        codeChallenge: "A".repeat(43),
        codeChallengeMethod: "S256",
        scopes: ["mcp"],
        createdAt: 1700000000000,
        ...overrides
    };
}

function createConsentRequest(transactionId, overrides = {}) {
    return createBrowserRequest({
        url: "/oauth/consent?transaction=" + encodeURIComponent(transactionId),
        ...overrides
    });
}

function createConsentPostRequest(transactionId, decision, overrides = {}) {
    return createBrowserRequest({
        url: "/oauth/consent",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: { transaction: transactionId, decision },
        ...overrides
    });
}

function createHarness(options = {}) {
    const captured = {
        codeHash: null,
        codeRecord: null,
        ttl: null,
        fetchClientId: null,
        consentId: null,
        consentTransaction: null,
        consentTtl: null,
        loadedConsentId: null,
        approvedConsent: null,
        consumedConsent: null,
        consentCreateAttempts: 0,
        codeCreateAttempts: 0
    };

    const metadata = options.metadata || {
        clientId: "https://client.example.com/metadata.json",
        clientName: "Test MCP Client",
        redirectUris: ["http://127.0.0.1:3344/callback"],
        grantTypes: ["authorization_code", "refresh_token"],
        responseTypes: ["code"],
        tokenEndpointAuthMethod: "none"
    };

    const fingerprint =
        ClientFingerprint.createClientFingerprint(metadata);

    const storage = {
        async getConsentTransaction(id) {
            captured.loadedConsentId = id;
            if (options.getConsentError) {
                throw new Error("Consent storage unavailable");
            }
            return options.consentTransaction || null;
        },

        async approveConsentTransaction(id, expected, grantData) {
            captured.approvedConsent = { id, expected, grantData };
            if (options.approvalError) {
                throw new Error("Consent approval failed");
            }
            return options.approvalResult === undefined ?
                { status: "approved", grant: { uid: 42 } } :
                options.approvalResult;
        },

        async consumeConsentTransaction(id, expected) {
            captured.consumedConsent = { id, expected };
            if (options.consumeError) {
                throw new Error("Consent consumption failed");
            }
            return options.consumeResult === undefined ?
                true : options.consumeResult;
        },

        async getUserAccess() {
            return options.userAccess === undefined ?
                { enabled: true, version: 1 } : options.userAccess;
        },

        async getClientGrant() {
            return options.clientGrant === undefined ?
                {
                    enabled: true,
                    version: 1,
                    metadataFingerprint: fingerprint
                } : options.clientGrant;
        },

        async createConsentTransaction(id, data, ttl) {
            captured.consentCreateAttempts += 1;
            captured.consentId = id;
            captured.consentTransaction = data;
            captured.consentTtl = ttl;

            if (options.consentStorageError) {
                throw new Error("Consent transaction storage failed");
            }

            if (Array.isArray(options.consentResults)) {
                return options.consentResults[
                    captured.consentCreateAttempts - 1
                ] ?? false;
            }

            return options.consentResult === undefined ?
                true : options.consentResult;
        },

        async createAuthorizationCode(hash, record, ttl) {
            captured.codeCreateAttempts += 1;
            captured.codeHash = hash;
            captured.codeRecord = record;
            captured.ttl = ttl;

            if (options.codeStorageError) {
                throw new Error("Authorization code storage failed");
            }

            if (Array.isArray(options.codeResults)) {
                return options.codeResults[
                    captured.codeCreateAttempts - 1
                ] ?? false;
            }

            return options.storageResult === undefined ?
                true : options.storageResult;
        }
    };

    const route = proxyquire("../src/routes/oauth", {
        "../i18n": {
            translate: async (req, res, key) =>
                key === "error-session-mismatch" ?
                    "A different browser session is required." : key
        },
        "../nodebb/meta": {
            getPublicUrl: () => "https://forum.example.com"
        },
        "../oauth/client-metadata-fetcher": {
            fetchClientMetadata: async clientId => {
                captured.fetchClientId = clientId;

                if (options.fetchError) {
                    throw new Error("Metadata fetch failed");
                }

                return options.metadataClientId ?
                    { ...metadata, clientId: options.metadataClientId } :
                    metadata;
            }
        },
        "../oauth/client-metadata": {
            isRedirectUriAllowed: () => options.redirectAllowed !== false
        },
        "../oauth/storage/runtime": {
            get: () => storage
        },
        "../oauth/tokens": {
            TTL: { authorizationCode: 300 },
            generateToken: () => "generated-authorization-code",
            hashToken: token => `hash:${token}`
        }
    });

    return { route, captured };
}

function createRevokeHarness(options = {}) {
    const captured = {
        revokedAccessTokens: [],
        revokedFamilies: [],
        fetchedClientId: null
    };

    const storage = {
        async getAccessToken(hash) {
            if (options.storageError) {
                throw new Error("Storage unavailable");
            }
            return options.accessRecord || null;
        },

        async revokeAccessToken(hash) {
            captured.revokedAccessTokens.push(hash);
            return true;
        },

        async getRefreshFamily(familyId) {
            if (options.storageError) {
                throw new Error("Storage unavailable");
            }
            return options.family || null;
        },

        async revokeRefreshFamily(familyId) {
            captured.revokedFamilies.push(familyId);
            return true;
        }
    };

    const route = proxyquire("../src/routes/oauth", {
        "../nodebb/meta": {
            getPublicUrl: () => "https://forum.example.com"
        },
        "../oauth/discovery": {},
        "../oauth/client-metadata-fetcher": {
            fetchClientMetadata: async clientId => {
                captured.fetchedClientId = clientId;
                if (options.fetchError) {
                    throw new Error("Metadata fetch failed");
                }
                return { clientId };
            }
        },
        "../oauth/client-metadata": {
            validateClientId: clientId => {
                if (options.invalidClientId) {
                    throw new Error("Invalid client ID");
                }
            }
        },
        "../oauth/storage/runtime": {
            get: () => {
                if (options.storageInitError) {
                    throw new Error("Storage unavailable");
                }
                return storage;
            }
        },
        "../oauth/tokens": {
            hashToken: token => `hash:${token}`
        }
    });

    return { route, captured };
}

function createRevokeRequest(token, overrides = {}) {
    return {
        headers: {
            "content-type": "application/x-www-form-urlencoded"
        },
        body: {
            token,
            client_id: "https://client.example.com/metadata.json",
            ...overrides
        }
    };
}

describe("OAuth routes", function () {
    it("returns authorization server metadata", async function () {
        const route = proxyquire("../src/routes/oauth", {
            "../nodebb/meta": {
                getPublicUrl: () => "https://forum.example.com"
            }
        });

        const res = createResponse();

        await route.authorizationServerMetadata({}, res);

        assert.equal(res.statusCode, 200);
        assert.equal(res.headers["Cache-Control"], "no-store");
        assert.equal(res.body.issuer, "https://forum.example.com");
        assert.equal(
            res.body.authorization_endpoint,
            "https://forum.example.com/oauth/authorize"
        );
    });

    it("returns 500 when public URL resolution fails", async function () {
        const route = proxyquire("../src/routes/oauth", {
            "../nodebb/meta": {
                getPublicUrl: () => {
                    throw new Error("URL unavailable");
                }
            }
        });

        const res = createResponse();
        const originalError = console.error;
        console.error = () => {};

        try {
            await route.authorizationServerMetadata({}, res);
        } finally {
            console.error = originalError;
        }

        assert.equal(res.statusCode, 500);
        assert.deepStrictEqual(res.body, {
            error: "OAuth discovery unavailable"
        });
    });

    it("issues an authorization code for a verified browser session", async function () {
        const { route, captured } = createHarness();
        const res = createResponse();

        await route.authorize(createBrowserRequest(), res);

        assert.equal(res.redirectCode, 302);

        const destination = new URL(res.redirectUrl);
        assert.equal(destination.origin, "http://127.0.0.1:3344");
        assert.equal(
            destination.searchParams.get("code"),
            "generated-authorization-code"
        );
        assert.equal(destination.searchParams.get("state"), "test-state");

        assert.equal(
            captured.fetchClientId,
            "https://client.example.com/metadata.json"
        );
        assert.equal(captured.codeHash, "hash:generated-authorization-code");
        assert.equal(captured.codeRecord.uid, 42);
        assert.equal(
            captured.codeRecord.clientId,
            "https://client.example.com/metadata.json"
        );
        assert.equal(
            captured.codeRecord.redirectUri,
            "http://127.0.0.1:3344/callback"
        );
        assert.deepStrictEqual(captured.codeRecord.scopes, ["mcp"]);
        assert.equal(captured.codeRecord.codeChallenge, "A".repeat(43));
        assert.equal(captured.codeRecord.codeChallengeMethod, "S256");
        assert.equal(captured.ttl, 300);
        assert.equal(res.headers["Cache-Control"], "no-store");
    });

    it("supports an authorization request without state", async function () {
        const { route } = createHarness();
        const req = createBrowserRequest();
        const url = new URL(req.url, "http://nodebb.invalid");
        url.searchParams.delete("state");
        req.url = `${url.pathname}${url.search}`;

        const res = createResponse();
        await route.authorize(req, res);

        assert.equal(res.redirectCode, 302);
        const destination = new URL(res.redirectUrl);
        assert.equal(
            destination.searchParams.get("code"),
            "generated-authorization-code"
        );
        assert.equal(destination.searchParams.has("state"), false);
    });

    it("creates a session-bound consent transaction for a new client", async function () {
        const { route, captured } = createHarness({
            clientGrant: null
        });
        const req = createBrowserRequest();
        const res = createResponse();

        const previousNodebb = global.nodebb;
        global.nodebb = {
            require(name) {
                assert.equal(name, "nconf");
                return {
                    get: key => key === "relative_path" ? "/community" : null
                };
            }
        };

        try {
            await route.authorize(req, res);
        } finally {
            if (previousNodebb === undefined) {
                delete global.nodebb;
            } else {
                global.nodebb = previousNodebb;
            }
        }

        assert.equal(res.redirectCode, 302);
        assert.equal(res.headers["Cache-Control"], "no-store");
        assert.equal(res.headers.Pragma, "no-cache");

        const destination = new URL(res.redirectUrl, "https://forum.example.com");
        assert.equal(destination.pathname, "/community/oauth/consent");

        assert.match(captured.consentId, /^[a-f0-9]{64}$/);
        assert.equal(
            destination.searchParams.get("transaction"),
            captured.consentId
        );

        assert.equal(captured.consentTtl, 300);
        assert.equal(captured.codeRecord, null);
        assert.equal(captured.codeHash, null);

        const transaction = captured.consentTransaction;
        assert.equal(transaction.uid, 42);
        assert.equal(transaction.clientId, "https://client.example.com/metadata.json");
        assert.equal(transaction.clientName, "Test MCP Client");
        assert.equal(transaction.redirectUri, "http://127.0.0.1:3344/callback");
        assert.equal(transaction.state, "test-state");
        assert.equal(transaction.codeChallenge, "A".repeat(43));
        assert.equal(transaction.codeChallengeMethod, "S256");
        assert.deepStrictEqual(transaction.scopes, ["mcp"]);
        assert.match(transaction.metadataFingerprint, /^[a-f0-9]{64}$/);
        assert.match(transaction.sessionBindingHash, /^[a-f0-9]{64}$/);
        assert.notEqual(transaction.sessionBindingHash, "test-browser-session");
        assert.equal(typeof transaction.createdAt, "number");
    });

    it("renders consent for the matching browser session", async function () {
        const transaction = createConsentTransaction();
        const { route, captured } = createHarness({ consentTransaction: transaction });
        const res = createResponse();

        await route.consent(createConsentRequest("a".repeat(64)), res);

        assert.equal(captured.loadedConsentId, "a".repeat(64));
        assert.equal(res.statusCode, 200);
        assert.equal(res.renderedView, "oauth/consent");
        assert.equal(res.renderedData.clientName, "Test MCP Client");
        assert.equal(res.headers["Cache-Control"], "no-store");
    });

    it("rejects consent from a different browser session", async function () {
        const transaction = createConsentTransaction();
        const { route } = createHarness({ consentTransaction: transaction });
        const req = createConsentRequest("b".repeat(64), {
            sessionID: "another-browser-session"
        });
        const res = createResponse();

        await route.consent(req, res);

        assert.equal(res.statusCode, 403);
        assert.match(res.renderedData.errorMessage, /different browser session/);
    });

    it("rejects consent when client metadata has changed", async function () {
        const transaction = createConsentTransaction();
        const metadata = {
            clientId: transaction.clientId,
            clientName: "Changed MCP Client",
            redirectUris: ["http://127.0.0.1:3344/callback"],
            grantTypes: ["authorization_code", "refresh_token"],
            responseTypes: ["code"],
            tokenEndpointAuthMethod: "none"
        };
        const { route } = createHarness({ consentTransaction: transaction, metadata });
        const res = createResponse();

        await route.consent(createConsentRequest("c".repeat(64)), res);

        assert.equal(res.statusCode, 409);
    });

    it("approves consent atomically and issues an authorization code", async function () {
        const transaction = createConsentTransaction();
        const { route, captured } = createHarness({ consentTransaction: transaction });
        const res = createResponse();

        await route.consentDecision(createConsentPostRequest("d".repeat(64), "approve"), res);

        assert.equal(captured.approvedConsent.id, "d".repeat(64));
        assert.equal(captured.approvedConsent.expected.uid, 42);
        assert.equal(captured.approvedConsent.expected.clientId, transaction.clientId);
        assert.equal(captured.approvedConsent.expected.sessionBindingHash, transaction.sessionBindingHash);
        assert.equal(captured.approvedConsent.expected.metadataFingerprint, transaction.metadataFingerprint);
        assert.equal(captured.approvedConsent.grantData.clientName, "Test MCP Client");

        assert.equal(res.redirectCode, 302);
        const destination = new URL(res.redirectUrl);
        assert.equal(destination.searchParams.get("code"), "generated-authorization-code");
        assert.equal(destination.searchParams.get("state"), "test-state");
        assert.equal(captured.codeRecord.uid, 42);
        assert.equal(captured.codeRecord.redirectUri, transaction.redirectUri);
        assert.deepStrictEqual(captured.codeRecord.scopes, ["mcp"]);
    });

    it("consumes denied consent and redirects access_denied", async function () {
        const transaction = createConsentTransaction();
        const { route, captured } = createHarness({ consentTransaction: transaction });
        const res = createResponse();

        await route.consentDecision(createConsentPostRequest("e".repeat(64), "deny"), res);

        assert.equal(captured.consumedConsent.id, "e".repeat(64));
        assert.equal(captured.consumedConsent.expected.uid, 42);
        assert.equal(captured.approvedConsent, null);
        assert.equal(captured.codeRecord, null);

        const destination = new URL(res.redirectUrl);
        assert.equal(destination.searchParams.get("error"), "access_denied");
        assert.equal(destination.searchParams.get("state"), "test-state");
    });

    it("does not issue a code for an already consumed transaction", async function () {
        const transaction = createConsentTransaction();
        const { route, captured } = createHarness({
            consentTransaction: transaction,
            approvalResult: { status: "missing", grant: null }
        });
        const res = createResponse();

        await route.consentDecision(createConsentPostRequest("f".repeat(64), "approve"), res);

        assert.equal(res.statusCode, 400);
        assert.equal(captured.codeRecord, null);
    });

    it("does not consume a transaction from a different session", async function () {
        const transaction = createConsentTransaction();
        const { route, captured } = createHarness({ consentTransaction: transaction });
        const req = createConsentPostRequest("1".repeat(64), "deny", {
            sessionID: "different-session"
        });
        const res = createResponse();

        await route.consentDecision(req, res);

        assert.equal(res.statusCode, 403);
        assert.equal(captured.consumedConsent, null);
        assert.equal(captured.approvedConsent, null);
        assert.equal(captured.codeRecord, null);
    });

    it("does not issue a code when global MCP access is disabled", async function () {
        const transaction = createConsentTransaction();
        const { route, captured } = createHarness({
            consentTransaction: transaction,
            approvalResult: { status: "disabled", grant: null }
        });
        const res = createResponse();

        await route.consentDecision(createConsentPostRequest("2".repeat(64), "approve"), res);

        assert.equal(res.statusCode, 403);
        assert.equal(captured.approvedConsent.id, "2".repeat(64));
        assert.equal(captured.codeRecord, null);
    });

    it("rejects API Bearer authentication for the browser authorization flow", async function () {
        const { route, captured } = createHarness();
        const req = createBrowserRequest({
            headers: { authorization: "Bearer api-token" }
        });
        const res = createResponse();

        await route.authorize(req, res);

        assert.equal(res.statusCode, 401);
        assert.deepStrictEqual(res.body, { error: "login_required" });
        assert.equal(captured.codeRecord, null);
        assert.equal(res.redirectUrl, null);
    });

    it("does not authorize when the Passport session UID differs", async function () {
        const { route, captured } = createHarness();
        const req = createBrowserRequest({
            uid: 99,
            user: { uid: 99 },
            session: { passport: { user: 42 } }
        });
        const res = createResponse();

        const previousNodebb = global.nodebb;
        global.nodebb = {
            require(name) {
                assert.equal(name, "nconf");
                return { get: key => key === "relative_path" ? "" : undefined };
            }
        };

        try {
            req.session.save = callback => callback(null);
            await route.authorize(req, res);
        } finally {
            if (previousNodebb === undefined) {
                delete global.nodebb;
            } else {
                global.nodebb = previousNodebb;
            }
        }

        assert.equal(res.redirectCode, 302);
        assert.equal(res.redirectUrl, "/login");
        assert.match(req.session.returnTo, /^\/oauth\/authorize\?/);
        assert.equal(captured.codeRecord, null);
    });

    it("rejects a redirect URI not registered in client metadata", async function () {
        const { route, captured } = createHarness({
            redirectAllowed: false
        });
        const res = createResponse();

        await route.authorize(createBrowserRequest(), res);

        assert.equal(res.statusCode, 400);
        assert.deepStrictEqual(res.body, { error: "invalid_request" });
        assert.equal(captured.codeRecord, null);
        assert.equal(res.redirectUrl, null);
    });

    it("rejects a client whose metadata cannot be fetched", async function () {
        const { route, captured } = createHarness({ fetchError: true });
        const res = createResponse();

        await route.authorize(createBrowserRequest(), res);

        assert.equal(res.statusCode, 400);
        assert.deepStrictEqual(res.body, { error: "invalid_client" });
        assert.equal(captured.codeRecord, null);
    });

    it("does not return a code when storage creation fails", async function () {
        const { route } = createHarness({ storageResult: false });
        const res = createResponse();
        const originalError = console.error;
        console.error = () => {};

        try {
            await route.authorize(createBrowserRequest(), res);
        } finally {
            console.error = originalError;
        }

        assert.equal(res.redirectCode, 302);
        const destination = new URL(res.redirectUrl);
        assert.equal(destination.searchParams.get("error"), "server_error");
        assert.equal(destination.searchParams.get("state"), "test-state");
        assert.equal(destination.searchParams.has("code"), false);
    });

    it("rejects an invalid PKCE challenge", async function () {
        const { route, captured } = createHarness();
        const req = createBrowserRequest();
        const url = new URL(req.url, "http://nodebb.invalid");
        url.searchParams.set("code_challenge", "invalid");
        req.url = `${url.pathname}${url.search}`;

        const res = createResponse();
        await route.authorize(req, res);

        assert.equal(res.redirectCode, 302);
        const destination = new URL(res.redirectUrl);
        assert.equal(destination.searchParams.get("error"), "invalid_request");
        assert.equal(captured.codeRecord, null);
    });

    describe("token revocation", function () {
        it("rejects a request without client_id", async function () {
            const { route, captured } = createRevokeHarness();
            const req = createRevokeRequest("A".repeat(43));
            delete req.body.client_id;
            const res = createResponse();

            await route.revoke(req, res);

            assert.equal(res.statusCode, 400);
            assert.equal(res.body.error, "invalid_request");
            assert.equal(captured.revokedAccessTokens.length, 0);
            assert.equal(captured.revokedFamilies.length, 0);
        });

        it("rejects Authorization header authentication", async function () {
            const { route, captured } = createRevokeHarness();
            const req = createRevokeRequest("A".repeat(43));
            req.headers.authorization = "Bearer test-token";
            const res = createResponse();

            await route.revoke(req, res);

            assert.equal(res.statusCode, 401);
            assert.equal(res.body.error, "invalid_client");
            assert.equal(captured.revokedAccessTokens.length, 0);
            assert.equal(captured.revokedFamilies.length, 0);
        });

        const accessToken = "A".repeat(43);
        const familyId = "a".repeat(32);
        const refreshToken = `${familyId}.${"B".repeat(43)}`;
        const clientId = "https://client.example.com/metadata.json";

        it("revokes an access token and its complete refresh family", async function () {
            const { route, captured } = createRevokeHarness({
                accessRecord: {
                    clientId,
                    familyId
                }
            });

            const res = createResponse();
            await route.revoke(createRevokeRequest(accessToken), res);

            assert.equal(res.statusCode, 200);
            assert.deepStrictEqual(res.body, {});
            assert.deepStrictEqual(
                captured.revokedAccessTokens,
                [`hash:${accessToken}`]
            );
            assert.deepStrictEqual(captured.revokedFamilies, [familyId]);
            assert.equal(res.headers["Cache-Control"], "no-store");
            assert.equal(res.headers.Pragma, "no-cache");
        });

        it("revokes a refresh family using its current refresh token", async function () {
            const { route, captured } = createRevokeHarness({
                family: {
                    clientId,
                    currentTokenHash: `hash:${refreshToken}`,
                    usedTokenHashes: []
                }
            });

            const res = createResponse();
            await route.revoke(createRevokeRequest(refreshToken), res);

            assert.equal(res.statusCode, 200);
            assert.deepStrictEqual(captured.revokedFamilies, [familyId]);
            assert.deepStrictEqual(captured.revokedAccessTokens, []);
        });

        it("revokes a refresh family using a previously used refresh token", async function () {
            const usedToken = `${familyId}.${"C".repeat(43)}`;

            const { route, captured } = createRevokeHarness({
                family: {
                    clientId,
                    currentTokenHash: `hash:${refreshToken}`,
                    usedTokenHashes: [`hash:${usedToken}`]
                }
            });

            const res = createResponse();
            await route.revoke(createRevokeRequest(usedToken), res);

            assert.equal(res.statusCode, 200);
            assert.deepStrictEqual(captured.revokedFamilies, [familyId]);
        });

        it("does not revoke a token belonging to another client", async function () {
            const { route, captured } = createRevokeHarness({
                accessRecord: {
                    clientId: "https://another-client.example/metadata.json",
                    familyId
                }
            });

            const res = createResponse();
            await route.revoke(createRevokeRequest(accessToken), res);

            assert.equal(res.statusCode, 200);
            assert.deepStrictEqual(captured.revokedAccessTokens, []);
            assert.deepStrictEqual(captured.revokedFamilies, []);
        });

        it("returns 200 for an unknown token", async function () {
            const { route, captured } = createRevokeHarness();
            const res = createResponse();

            await route.revoke(
                createRevokeRequest("unknown-token"),
                res
            );

            assert.equal(res.statusCode, 200);
            assert.deepStrictEqual(res.body, {});
            assert.deepStrictEqual(captured.revokedAccessTokens, []);
            assert.deepStrictEqual(captured.revokedFamilies, []);
        });

        it("ignores an unsupported token_type_hint", async function () {
            const { route, captured } = createRevokeHarness({
                accessRecord: {
                    clientId,
                    familyId
                }
            });

            const res = createResponse();
            await route.revoke(
                createRevokeRequest(accessToken, {
                    token_type_hint: "unsupported_token_type"
                }),
                res
            );

            assert.equal(res.statusCode, 200);
            assert.deepStrictEqual(
                captured.revokedAccessTokens,
                [`hash:${accessToken}`]
            );
            assert.deepStrictEqual(captured.revokedFamilies, [familyId]);
        });

        it("revokes tokens without depending on client metadata availability", async function () {
            const { route, captured } = createRevokeHarness({
                fetchError: true,
                accessRecord: {
                    clientId,
                    familyId
                }
            });
            const res = createResponse();

            await route.revoke(createRevokeRequest(accessToken), res);

            assert.equal(res.statusCode, 200);
            assert.deepStrictEqual(res.body, {});
            assert.deepStrictEqual(
                captured.revokedAccessTokens,
                [`hash:${accessToken}`]
            );
            assert.deepStrictEqual(captured.revokedFamilies, [familyId]);
        });

        it("returns 500 when storage is unavailable", async function () {
            const { route } = createRevokeHarness({ storageError: true });
            const res = createResponse();
            const originalError = console.error;
            console.error = () => {};

            try {
                await route.revoke(createRevokeRequest(accessToken), res);
            } finally {
                console.error = originalError;
            }

            assert.equal(res.statusCode, 500);
            assert.deepStrictEqual(res.body, { error: "server_error" });
        });
    });

});

describe("OAuth authorization request validation", function () {
    function setAuthorizeParams(req, update) {
        const url = new URL(req.url, "http://nodebb.invalid");
        update(url.searchParams);
        req.url = `${url.pathname}${url.search}`;
    }

    it("rejects duplicate client_id parameters", async function () {
        const { route, captured } = createHarness();
        const req = createBrowserRequest();

        setAuthorizeParams(req, params => {
            params.append("client_id", "https://another-client.example/metadata.json");
        });

        const res = createResponse();
        await route.authorize(req, res);

        assert.equal(res.statusCode, 400);
        assert.deepStrictEqual(res.body, { error: "invalid_request" });
        assert.equal(captured.fetchClientId, null);
        assert.equal(captured.codeRecord, null);
    });

    it("rejects duplicate state without reflecting either value", async function () {
        const { route, captured } = createHarness();
        const req = createBrowserRequest();

        setAuthorizeParams(req, params => {
            params.append("state", "second-state");
        });

        const res = createResponse();
        await route.authorize(req, res);

        assert.equal(res.redirectCode, 302);

        const destination = new URL(res.redirectUrl);
        assert.equal(destination.searchParams.get("error"), "invalid_request");
        assert.equal(destination.searchParams.has("state"), false);
        assert.equal(captured.codeRecord, null);
    });

    it("rejects an unsupported response_type", async function () {
        const { route, captured } = createHarness();
        const req = createBrowserRequest();

        setAuthorizeParams(req, params => {
            params.set("response_type", "token");
        });

        const res = createResponse();
        await route.authorize(req, res);

        const destination = new URL(res.redirectUrl);
        assert.equal(destination.searchParams.get("error"), "unsupported_response_type");
        assert.equal(destination.searchParams.get("state"), "test-state");
        assert.equal(captured.codeRecord, null);
    });

    it("rejects unsupported scopes", async function () {
        const { route, captured } = createHarness();
        const req = createBrowserRequest();

        setAuthorizeParams(req, params => {
            params.set("scope", "mcp profile");
        });

        const res = createResponse();
        await route.authorize(req, res);

        const destination = new URL(res.redirectUrl);
        assert.equal(destination.searchParams.get("error"), "invalid_scope");
        assert.equal(destination.searchParams.get("state"), "test-state");
        assert.equal(captured.codeRecord, null);
        assert.equal(captured.consentTransaction, null);
    });

    it("rejects a PKCE challenge method other than S256", async function () {
        const { route, captured } = createHarness();
        const req = createBrowserRequest();

        setAuthorizeParams(req, params => {
            params.set("code_challenge_method", "plain");
        });

        const res = createResponse();
        await route.authorize(req, res);

        const destination = new URL(res.redirectUrl);
        assert.equal(destination.searchParams.get("error"), "invalid_request");
        assert.equal(captured.codeRecord, null);
    });

    it("rejects an authorization URL with an unexpected path", async function () {
        const { route, captured } = createHarness();
        const req = createBrowserRequest({
            url: "/another/path?client_id=https%3A%2F%2Fclient.example.com%2Fmetadata.json"
        });

        const res = createResponse();
        await route.authorize(req, res);

        assert.equal(res.statusCode, 400);
        assert.deepStrictEqual(res.body, { error: "invalid_request" });
        assert.equal(captured.fetchClientId, null);
    });

    it("returns a server error when saving the login return path fails", async function () {
        const { route, captured } = createHarness();
        const req = createBrowserRequest({
            loggedIn: false,
            session: {
                passport: { user: 42 },
                save(callback) {
                    callback(new Error("Session store unavailable"));
                }
            }
        });

        const previousNodebb = global.nodebb;
        global.nodebb = {
            require(name) {
                assert.equal(name, "nconf");
                return { get: key => key === "relative_path" ? "" : undefined };
            }
        };

        const originalError = console.error;
        console.error = () => {};

        const res = createResponse();

        try {
            await route.authorize(req, res);
        } finally {
            console.error = originalError;
            if (previousNodebb === undefined) {
                delete global.nodebb;
            } else {
                global.nodebb = previousNodebb;
            }
        }

        assert.equal(res.statusCode, 500);
        assert.deepStrictEqual(res.body, { error: "server_error" });
        assert.equal(res.redirectUrl, null);
        assert.equal(captured.fetchClientId, null);
    });
});

describe("OAuth consent validation", function () {
    it("rejects duplicate transaction parameters", async function () {
        const transaction = createConsentTransaction();
        const { route, captured } = createHarness({
            consentTransaction: transaction
        });

        const req = createConsentRequest("a".repeat(64));
        const url = new URL(req.url, "http://nodebb.invalid");
        url.searchParams.append("transaction", "b".repeat(64));
        req.url = `${url.pathname}${url.search}`;

        const res = createResponse();
        await route.consent(req, res);

        assert.equal(res.statusCode, 400);
        assert.equal(res.renderedView, "oauth/consent");
        assert.equal(captured.loadedConsentId, null);
    });

    it("returns 503 when client metadata is unavailable on the consent page", async function () {
        const transaction = createConsentTransaction();
        const { route } = createHarness({
            consentTransaction: transaction,
            fetchError: true
        });

        const res = createResponse();
        await route.consent(createConsentRequest("c".repeat(64)), res);

        assert.equal(res.statusCode, 503);
        assert.equal(res.renderedView, "oauth/consent");
        assert.equal(res.renderedData.errorMessage, "error-client-unavailable");
    });

    it("rejects a consent decision with the wrong content type", async function () {
        const transaction = createConsentTransaction();
        const { route, captured } = createHarness({
            consentTransaction: transaction
        });

        const req = createConsentPostRequest("d".repeat(64), "approve");
        req.headers["content-type"] = "application/json";

        const res = createResponse();
        await route.consentDecision(req, res);

        assert.equal(res.statusCode, 400);
        assert.equal(res.renderedData.errorMessage, "error-invalid-form");
        assert.equal(captured.approvedConsent, null);
        assert.equal(captured.consumedConsent, null);
        assert.equal(captured.codeRecord, null);
    });

    it("does not redirect after a denied transaction could not be consumed", async function () {
        const transaction = createConsentTransaction();
        const { route, captured } = createHarness({
            consentTransaction: transaction,
            consumeResult: false
        });

        const res = createResponse();
        await route.consentDecision(
            createConsentPostRequest("e".repeat(64), "deny"),
            res
        );

        assert.equal(res.statusCode, 400);
        assert.equal(res.renderedData.errorMessage, "error-transaction-used");
        assert.equal(captured.consumedConsent.id, "e".repeat(64));
        assert.equal(captured.approvedConsent, null);
        assert.equal(captured.codeRecord, null);
        assert.equal(res.redirectUrl, null);
    });
});

describe("OAuth storage retry and metadata failures", function () {
    it("stops after three failed consent transaction creation attempts", async function () {
        const { route, captured } = createHarness({
            clientGrant: { enabled: false, version: 1 },
            consentResults: [false, false, false]
        });

        const req = createBrowserRequest();
        const res = createResponse();

        const originalError = console.error;
        console.error = () => {};

        try {
            await route.authorize(req, res);
        } finally {
            console.error = originalError;
        }

        assert.equal(captured.consentCreateAttempts, 3);
        assert.equal(captured.codeCreateAttempts, 0);
        assert.equal(res.redirectCode, 302);

        const destination = new URL(res.redirectUrl);
        assert.equal(destination.searchParams.get("error"), "server_error");
        assert.equal(destination.searchParams.get("state"), "test-state");
    });

    it("stops after three failed authorization code creation attempts during direct authorization", async function () {
        const { route, captured } = createHarness({
            codeResults: [false, false, false]
        });

        const req = createBrowserRequest();
        const res = createResponse();

        const originalError = console.error;
        console.error = () => {};

        try {
            await route.authorize(req, res);
        } finally {
            console.error = originalError;
        }

        assert.equal(captured.codeCreateAttempts, 3);
        assert.equal(captured.consentCreateAttempts, 0);
        assert.equal(res.redirectCode, 302);

        const destination = new URL(res.redirectUrl);
        assert.equal(destination.searchParams.get("error"), "server_error");
        assert.equal(destination.searchParams.get("state"), "test-state");
    });

    it("stops after three failed authorization code creation attempts after consent approval", async function () {
        const transaction = createConsentTransaction();
        const { route, captured } = createHarness({
            consentTransaction: transaction,
            codeResults: [false, false, false]
        });

        const req = createConsentPostRequest("f".repeat(64), "approve");
        const res = createResponse();

        const originalError = console.error;
        console.error = () => {};

        try {
            await route.consentDecision(req, res);
        } finally {
            console.error = originalError;
        }

        assert.equal(captured.approvedConsent.id, "f".repeat(64));
        assert.equal(captured.codeCreateAttempts, 3);
        assert.equal(res.statusCode, 500);
        assert.equal(res.renderedView, "oauth/consent");
        assert.equal(res.renderedData.errorMessage, "error-consent-process");
        assert.equal(res.redirectUrl, null);
    });

    it("rejects metadata whose client ID differs from the requested client ID", async function () {
        const { route, captured } = createHarness({
            metadataClientId: "https://different-client.example/metadata.json"
        });

        const req = createBrowserRequest();
        const res = createResponse();

        await route.authorize(req, res);

        assert.equal(
            captured.fetchClientId,
            "https://client.example.com/metadata.json"
        );
        assert.equal(res.statusCode, 400);
        assert.deepStrictEqual(res.body, { error: "invalid_client" });
        assert.equal(captured.codeCreateAttempts, 0);
        assert.equal(captured.consentCreateAttempts, 0);
    });
});

describe("OAuth consent transaction integrity and storage errors", function () {
    async function runQuietly(callback) {
        const originalError = console.error;
        console.error = () => {};

        try {
            return await callback();
        } finally {
            console.error = originalError;
        }
    }

    it("rejects a consent transaction with an invalid user ID", async function () {
        const transaction = {
            ...createConsentTransaction(),
            uid: 0
        };

        const { route, captured } = createHarness({
            consentTransaction: transaction
        });

        const res = createResponse();

        await route.consent(createConsentRequest("a".repeat(64)), res);

        assert.equal(res.statusCode, 400);
        assert.equal(res.renderedData.errorMessage, "error-invalid-transaction");
        assert.equal(captured.loadedConsentId, "a".repeat(64));
    });

    it("rejects a consent transaction with a malformed metadata fingerprint", async function () {
        const transaction = {
            ...createConsentTransaction(),
            metadataFingerprint: "invalid"
        };

        const { route, captured } = createHarness({
            consentTransaction: transaction
        });

        const res = createResponse();

        await route.consent(createConsentRequest("b".repeat(64)), res);

        assert.equal(res.statusCode, 400);
        assert.equal(res.renderedData.errorMessage, "error-invalid-transaction");
        assert.equal(captured.loadedConsentId, "b".repeat(64));
    });

    it("does not issue a code for a corrupted transaction submitted for approval", async function () {
        const transaction = {
            ...createConsentTransaction(),
            scopes: ["mcp", "admin"]
        };

        const { route, captured } = createHarness({
            consentTransaction: transaction
        });

        const res = createResponse();

        await route.consentDecision(
            createConsentPostRequest("c".repeat(64), "approve"),
            res
        );

        assert.equal(res.statusCode, 400);
        assert.equal(res.renderedData.errorMessage, "error-invalid-transaction");
        assert.equal(captured.approvedConsent, null);
        assert.equal(captured.codeCreateAttempts, 0);
    });

    it("renders a storage error when loading the consent page fails", async function () {
        const { route, captured } = createHarness({
            getConsentError: true
        });

        const res = createResponse();

        await runQuietly(() =>
            route.consent(createConsentRequest("d".repeat(64)), res)
        );

        assert.equal(res.statusCode, 500);
        assert.equal(res.renderedData.errorMessage, "error-consent-load");
        assert.equal(captured.loadedConsentId, "d".repeat(64));
        assert.equal(captured.codeCreateAttempts, 0);
    });

    it("renders a storage error when loading a consent decision fails", async function () {
        const { route, captured } = createHarness({
            getConsentError: true
        });

        const res = createResponse();

        await runQuietly(() =>
            route.consentDecision(
                createConsentPostRequest("e".repeat(64), "approve"),
                res
            )
        );

        assert.equal(res.statusCode, 500);
        assert.equal(res.renderedData.errorMessage, "error-consent-process");
        assert.equal(captured.loadedConsentId, "e".repeat(64));
        assert.equal(captured.approvedConsent, null);
        assert.equal(captured.codeCreateAttempts, 0);
    });

    it("renders an error when atomic consent approval fails", async function () {
        const transaction = createConsentTransaction();
        const { route, captured } = createHarness({
            consentTransaction: transaction,
            approvalError: true
        });

        const res = createResponse();

        await runQuietly(() =>
            route.consentDecision(
                createConsentPostRequest("f".repeat(64), "approve"),
                res
            )
        );

        assert.equal(res.statusCode, 500);
        assert.equal(res.renderedData.errorMessage, "error-consent-process");
        assert.equal(captured.approvedConsent.id, "f".repeat(64));
        assert.equal(captured.codeCreateAttempts, 0);
    });

    it("renders an error when consuming a denied consent transaction fails", async function () {
        const transaction = createConsentTransaction();
        const { route, captured } = createHarness({
            consentTransaction: transaction,
            consumeError: true
        });

        const res = createResponse();

        await runQuietly(() =>
            route.consentDecision(
                createConsentPostRequest("1".repeat(64), "deny"),
                res
            )
        );

        assert.equal(res.statusCode, 500);
        assert.equal(res.renderedData.errorMessage, "error-consent-process");
        assert.equal(captured.consumedConsent.id, "1".repeat(64));
        assert.equal(res.redirectUrl, null);
        assert.equal(captured.codeCreateAttempts, 0);
    });
});

describe("OAuth browser session and state boundaries", function () {
    function setState(req, state) {
        const url = new URL(req.url, "http://nodebb.invalid");
        url.searchParams.set("state", state);
        req.url = `${url.pathname}${url.search}`;
    }

    async function withLoginSession(callback) {
        const previousNodebb = global.nodebb;
        global.nodebb = {
            require(name) {
                assert.equal(name, "nconf");
                return {
                    get: key => key === "relative_path" ? "" : undefined
                };
            }
        };

        try {
            return await callback();
        } finally {
            if (previousNodebb === undefined) {
                delete global.nodebb;
            } else {
                global.nodebb = previousNodebb;
            }
        }
    }

    function addSessionSave(req) {
        req.session.save = callback => callback(null);
        return req;
    }

    it("redirects to login when the browser session ID is missing", async function () {
        const { route, captured } = createHarness();
        const req = addSessionSave(createBrowserRequest());
        delete req.sessionID;

        const res = createResponse();
        await withLoginSession(() => route.authorize(req, res));

        assert.equal(res.redirectCode, 302);
        assert.equal(res.redirectUrl, "/login");
        assert.match(req.session.returnTo, /^\/oauth\/authorize\?/);
        assert.equal(captured.fetchClientId, null);
    });

    it("redirects to login when the browser session ID exceeds 256 characters", async function () {
        const { route, captured } = createHarness();
        const req = addSessionSave(createBrowserRequest({
            sessionID: "s".repeat(257)
        }));

        const res = createResponse();
        await withLoginSession(() => route.authorize(req, res));

        assert.equal(res.redirectCode, 302);
        assert.equal(res.redirectUrl, "/login");
        assert.equal(captured.fetchClientId, null);
    });

    it("redirects to login when the request UID differs from the authenticated user", async function () {
        const { route, captured } = createHarness();
        const req = addSessionSave(createBrowserRequest());
        req.uid = 43;

        const res = createResponse();
        await withLoginSession(() => route.authorize(req, res));

        assert.equal(res.redirectCode, 302);
        assert.equal(res.redirectUrl, "/login");
        assert.equal(captured.fetchClientId, null);
    });

    it("accepts state at the maximum length of 1024 characters", async function () {
        const { route, captured } = createHarness();
        const req = createBrowserRequest();
        const state = "x".repeat(1024);
        setState(req, state);

        const res = createResponse();
        await route.authorize(req, res);

        assert.equal(res.redirectCode, 302);
        const destination = new URL(res.redirectUrl);
        assert.equal(destination.searchParams.get("code"), "generated-authorization-code");
        assert.equal(destination.searchParams.get("state"), state);
        assert.equal(captured.codeCreateAttempts, 1);
    });

    it("rejects state longer than 1024 characters without reflecting it", async function () {
        const { route, captured } = createHarness();
        const req = createBrowserRequest();
        setState(req, "x".repeat(1025));

        const res = createResponse();
        await route.authorize(req, res);

        const destination = new URL(res.redirectUrl);
        assert.equal(destination.searchParams.get("error"), "invalid_request");
        assert.equal(destination.searchParams.has("state"), false);
        assert.equal(captured.codeCreateAttempts, 0);
        assert.equal(captured.consentCreateAttempts, 0);
    });

    it("rejects state containing control characters without reflecting it", async function () {
        const { route, captured } = createHarness();
        const req = createBrowserRequest();
        setState(req, "valid-prefix\ninvalid-suffix");

        const res = createResponse();
        await route.authorize(req, res);

        const destination = new URL(res.redirectUrl);
        assert.equal(destination.searchParams.get("error"), "invalid_request");
        assert.equal(destination.searchParams.has("state"), false);
        assert.equal(captured.codeCreateAttempts, 0);
        assert.equal(captured.consentCreateAttempts, 0);
    });
});
