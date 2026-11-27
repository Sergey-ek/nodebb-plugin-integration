"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();

const Tokens = require("../src/oauth/tokens");

const CLIENT_ID = "https://client.example.com/metadata.json";
const REDIRECT_URI = "http://127.0.0.1:3344/callback";
const CODE = "test-authorization-code";
const VERIFIER = "A".repeat(43);
const CHALLENGE = crypto
    .createHash("sha256")
    .update(VERIFIER)
    .digest("base64url");

const FAMILY_ID = "0123456789abcdef0123456789abcdef";
const REFRESH_SECRET = "R".repeat(43);
const REFRESH_TOKEN = `${FAMILY_ID}.${REFRESH_SECRET}`;

function createResponse() {
    return {
        headers: {},
        statusCode: 200,
        body: null,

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
        }
    };
}

function createRequest(body, overrides = {}) {
    return {
        headers: {
            "content-type": "application/x-www-form-urlencoded"
        },
        body,
        ...overrides
    };
}

function createHarness(options = {}) {
    const captured = {
        consumedCodes: [],
        createdFamilies: [],
        createdAccessTokens: [],
        revokedFamilies: [],
        revokedAccessTokens: [],
        rotations: [],
        clientFetches: [],
        permissionChecks: []
    };

    let codeConsumed = false;

    const codeRecord = options.codeRecord || {
        uid: 42,
        clientId: CLIENT_ID,
        redirectUri: REDIRECT_URI,
        codeChallenge: CHALLENGE,
        codeChallengeMethod: "S256",
        scopes: ["mcp"],
        createdAt: Date.now()
    };

    const family = options.family || null;

    const storage = {
        async getUserAccess(uid) {
            assert.equal(uid, 42);
            return { enabled: true, version: 1 };
        },

        async getClientGrant(uid, clientId) {
            assert.equal(uid, 42);
            assert.equal(clientId, CLIENT_ID);
            return {
                enabled: true,
                version: 1,
                metadataFingerprint: "a".repeat(64)
            };
        },

        async consumeAuthorizationCode(hash) {
            captured.consumedCodes.push(hash);

            if (
                codeConsumed ||
                hash !== Tokens.hashToken(CODE)
            ) {
                return null;
            }

            codeConsumed = true;
            return codeRecord;
        },

        async createRefreshFamily(familyId, record, ttl) {
            captured.createdFamilies.push({
                familyId,
                record: { ...record },
                ttl
            });

            if (options.familyCreationFails) {
                return false;
            }

            return true;
        },

        async createAccessToken(hash, record, ttl) {
            captured.createdAccessTokens.push({
                hash,
                record: { ...record },
                ttl
            });

            return options.accessCreationFails !== true;
        },

        async revokeRefreshFamily(familyId) {
            captured.revokedFamilies.push(familyId);

            if (family && familyId === FAMILY_ID) {
                family.revoked = true;
            }

            return true;
        },

        async getRefreshFamily(familyId) {
            return familyId === FAMILY_ID ? family : null;
        },

        async getAccessToken(hash) {
            const record = options.accessRecord || null;
            return record && hash === Tokens.hashToken(
                options.accessToken || "A".repeat(43)
            ) ? record : null;
        },

        async revokeAccessToken(hash) {
            captured.revokedAccessTokens.push(hash);
            return true;
        },

        async rotateRefreshToken(
            familyId,
            presentedHash,
            nextHash,
            ttl
        ) {
            captured.rotations.push({
                familyId,
                presentedHash,
                nextHash,
                ttl
            });

            if (!family || familyId !== FAMILY_ID || family.revoked) {
                return { status: "invalid" };
            }

            if (family.currentTokenHash === presentedHash) {
                family.usedTokenHashes.push(presentedHash);
                family.currentTokenHash = nextHash;

                return {
                    status: "rotated",
                    family: { ...family }
                };
            }

            if (family.usedTokenHashes.includes(presentedHash)) {
                family.revoked = true;
                return {
                    status: "reused",
                    family: { ...family }
                };
            }

            return { status: "invalid" };
        }
    };

    const route = proxyquire("../src/routes/oauth", {
        "../nodebb/meta": {
            getPublicUrl: () => "https://forum.example.com"
        },
        "../oauth/discovery": {},
        "../oauth/client-metadata-fetcher": {
            fetchClientMetadata: async clientId => {
                captured.clientFetches.push(clientId);

                if (options.fetchError) {
                    throw new Error("Metadata unavailable");
                }

                return { clientId };
            }
        },
        "../oauth/client-metadata": {
            validateClientId(clientId) {
                if (clientId !== CLIENT_ID) {
                    throw new Error("Invalid client ID");
                }
            },
            isRedirectUriAllowed(client, redirectUri) {
                return options.redirectAllowed !== false &&
                    redirectUri === REDIRECT_URI;
            }
        },
        "../oauth/storage/runtime": {
            get: () => storage
        },
        "../oauth/permissions": {
            getActivePermissionSnapshot: async (receivedStorage, uid, client) => {
                captured.permissionChecks.push({ receivedStorage, uid, client });

                return options.permissionSnapshot || {
                    active: true,
                    userAccessVersion: 1,
                    grantVersion: 1,
                    metadataFingerprint: "a".repeat(64)
                };
            }
        }
    });

    return { route, storage, captured, family };
}

function createFamily() {
    return {
        uid: 42,
        clientId: CLIENT_ID,
        scopes: ["mcp"],
        userAccessVersion: 1,
        grantVersion: 1,
        metadataFingerprint: "a".repeat(64),
        currentTokenHash: Tokens.hashToken(REFRESH_TOKEN),
        usedTokenHashes: [],
        revoked: false,
        createdAt: Date.now()
    };
}

function authorizationCodeRequest(overrides = {}) {
    return createRequest({
        grant_type: "authorization_code",
        client_id: CLIENT_ID,
        code: CODE,
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
        ...overrides
    });
}

function refreshRequest(overrides = {}) {
    return createRequest({
        grant_type: "refresh_token",
        client_id: CLIENT_ID,
        refresh_token: REFRESH_TOKEN,
        ...overrides
    });
}

function revokeRequest(token, overrides = {}) {
    return createRequest({
        token,
        client_id: CLIENT_ID,
        ...overrides
    });
}

describe("OAuth token endpoint", function () {
    it("exchanges a valid authorization code and PKCE verifier", async function () {
        const { route, captured } = createHarness();
        const res = createResponse();

        await route.token(authorizationCodeRequest(), res);

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.token_type, "Bearer");
        assert.equal(res.body.expires_in, Tokens.TTL.accessToken);
        assert.equal(res.body.scope, "mcp");
        assert.match(res.body.access_token, /^[A-Za-z0-9_-]{43}$/);
        assert.match(
            res.body.refresh_token,
            /^[a-f0-9]{32}\.[A-Za-z0-9_-]{43}$/
        );

        assert.equal(captured.consumedCodes.length, 1);
        assert.equal(captured.createdFamilies.length, 1);
        assert.equal(captured.createdAccessTokens.length, 1);

        const accessRecord = captured.createdAccessTokens[0].record;
        const familyRecord = captured.createdFamilies[0].record;

        assert.equal(accessRecord.uid, 42);
        assert.equal(accessRecord.clientId, CLIENT_ID);
        assert.equal(accessRecord.familyId, captured.createdFamilies[0].familyId);
        assert.deepStrictEqual(accessRecord.scopes, ["mcp"]);
        assert.equal(accessRecord.userAccessVersion, 1);
        assert.equal(accessRecord.grantVersion, 1);
        assert.equal(accessRecord.metadataFingerprint, "a".repeat(64));

        assert.equal(familyRecord.uid, 42);
        assert.equal(familyRecord.clientId, CLIENT_ID);
        assert.equal(familyRecord.userAccessVersion, 1);
        assert.equal(familyRecord.grantVersion, 1);
        assert.equal(familyRecord.metadataFingerprint, "a".repeat(64));
        assert.equal(captured.permissionChecks.length, 1);
        assert.equal(
            familyRecord.currentTokenHash,
            Tokens.hashToken(res.body.refresh_token)
        );

        assert.equal(
            captured.createdAccessTokens[0].hash,
            Tokens.hashToken(res.body.access_token)
        );

        assert.equal(res.headers["Cache-Control"], "no-store");
        assert.equal(res.headers.Pragma, "no-cache");
    });

    it("rejects reuse of an authorization code", async function () {
        const { route, captured } = createHarness();

        const firstResponse = createResponse();
        await route.token(authorizationCodeRequest(), firstResponse);
        assert.equal(firstResponse.statusCode, 200);

        const secondResponse = createResponse();
        await route.token(authorizationCodeRequest(), secondResponse);

        assert.equal(secondResponse.statusCode, 400);
        assert.equal(secondResponse.body.error, "invalid_grant");
        assert.equal(captured.consumedCodes.length, 2);
        assert.equal(captured.createdFamilies.length, 1);
    });

    it("rejects an incorrect PKCE verifier", async function () {
        const { route, captured } = createHarness();
        const res = createResponse();

        await route.token(
            authorizationCodeRequest({
                code_verifier: "B".repeat(43)
            }),
            res
        );

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error, "invalid_grant");
        assert.equal(captured.consumedCodes.length, 1);
        assert.equal(captured.createdFamilies.length, 0);
    });

    it("rejects a redirect URI different from the authorization request", async function () {
        const { route, captured } = createHarness();
        const res = createResponse();

        await route.token(
            authorizationCodeRequest({
                redirect_uri: "http://127.0.0.1:9999/callback"
            }),
            res
        );

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error, "invalid_grant");
        assert.equal(captured.consumedCodes.length, 0);
        assert.equal(captured.createdFamilies.length, 0);
    });

    it("rejects an authorization code issued to another client", async function () {
        const { route, captured } = createHarness({
            codeRecord: {
                uid: 42,
                clientId: "https://other.example.com/metadata.json",
                redirectUri: REDIRECT_URI,
                codeChallenge: CHALLENGE,
                codeChallengeMethod: "S256",
                scopes: ["mcp"]
            }
        });
        const res = createResponse();

        await route.token(authorizationCodeRequest(), res);

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error, "invalid_grant");
        assert.equal(captured.createdFamilies.length, 0);
    });

    it("rotates a valid refresh token and issues a new access token", async function () {
        const family = createFamily();
        const { route, captured } = createHarness({ family });
        const res = createResponse();

        await route.token(refreshRequest(), res);

        assert.equal(res.statusCode, 200);
        assert.equal(res.body.token_type, "Bearer");
        assert.equal(res.body.expires_in, Tokens.TTL.accessToken);
        assert.equal(res.body.scope, "mcp");

        assert.match(res.body.access_token, /^[A-Za-z0-9_-]{43}$/);
        assert.match(
            res.body.refresh_token,
            new RegExp(`^${FAMILY_ID}\\.[A-Za-z0-9_-]{43}$`)
        );

        assert.equal(captured.rotations.length, 1);
        assert.equal(captured.createdAccessTokens.length, 1);
        assert.equal(captured.revokedFamilies.length, 0);

        assert.equal(
            family.currentTokenHash,
            Tokens.hashToken(res.body.refresh_token)
        );
        assert.equal(
            family.usedTokenHashes[0],
            Tokens.hashToken(REFRESH_TOKEN)
        );

        assert.equal(
            captured.createdAccessTokens[0].record.uid,
            42
        );
        assert.equal(
            captured.createdAccessTokens[0].record.familyId,
            FAMILY_ID
        );
        assert.equal(
            captured.createdAccessTokens[0].record.userAccessVersion,
            1
        );
        assert.equal(
            captured.createdAccessTokens[0].record.grantVersion,
            1
        );
        assert.equal(
            captured.createdAccessTokens[0].record.metadataFingerprint,
            "a".repeat(64)
        );
        assert.equal(captured.permissionChecks.length, 1);
        assert.equal(captured.clientFetches.length, 1);
    });

    it("rejects reuse of an old refresh token and revokes its family", async function () {
        const family = createFamily();
        const { route, captured } = createHarness({ family });

        const firstResponse = createResponse();
        await route.token(refreshRequest(), firstResponse);
        assert.equal(firstResponse.statusCode, 200);

        const secondResponse = createResponse();
        await route.token(refreshRequest(), secondResponse);

        assert.equal(secondResponse.statusCode, 400);
        assert.equal(secondResponse.body.error, "invalid_grant");
        assert.equal(family.revoked, true);
        assert.equal(captured.rotations.length, 2);
    });

    it("rejects a refresh token belonging to another client", async function () {
        const family = createFamily();
        family.clientId = "https://other.example.com/metadata.json";

        const { route, captured } = createHarness({ family });
        const res = createResponse();

        await route.token(refreshRequest(), res);

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error, "invalid_grant");
        assert.equal(captured.rotations.length, 0);
        assert.equal(captured.createdAccessTokens.length, 0);
        assert.equal(family.revoked, false);
    });

    it("revokes the refresh family if access-token creation fails after rotation", async function () {
        const family = createFamily();
        const { route, captured } = createHarness({
            family,
            accessCreationFails: true
        });
        const res = createResponse();

        const originalError = console.error;
        console.error = () => {};

        try {
            await route.token(refreshRequest(), res);
        } finally {
            console.error = originalError;
        }

        assert.equal(res.statusCode, 500);
        assert.equal(res.body.error, "server_error");
        assert.equal(captured.rotations.length, 1);
        assert.equal(captured.createdAccessTokens.length, 3);
        assert.deepStrictEqual(captured.revokedFamilies, [FAMILY_ID]);
        assert.equal(family.revoked, true);
    });


    it("does not rotate a refresh token when global user access is disabled", async function () {
        const family = createFamily();
        const { route, captured } = createHarness({
            family,
            permissionSnapshot: {
                active: false,
                reason: "user_access_disabled"
            }
        });
        const res = createResponse();

        await route.token(refreshRequest(), res);

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error, "invalid_grant");
        assert.equal(captured.permissionChecks.length, 1);
        assert.equal(captured.rotations.length, 0);
        assert.equal(captured.createdAccessTokens.length, 0);
        assert.equal(family.revoked, false);
    });

    it("does not rotate a refresh token when its client grant is revoked", async function () {
        const family = createFamily();
        const { route, captured } = createHarness({
            family,
            permissionSnapshot: {
                active: false,
                reason: "grant_disabled"
            }
        });
        const res = createResponse();

        await route.token(refreshRequest(), res);

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error, "invalid_grant");
        assert.equal(captured.rotations.length, 0);
        assert.equal(captured.createdAccessTokens.length, 0);
        assert.equal(family.revoked, false);
    });

    it("does not rotate a refresh token when the CIMD fingerprint changes", async function () {
        const family = createFamily();
        const { route, captured } = createHarness({
            family,
            permissionSnapshot: {
                active: true,
                userAccessVersion: 1,
                grantVersion: 1,
                metadataFingerprint: "b".repeat(64)
            }
        });
        const res = createResponse();

        await route.token(refreshRequest(), res);

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error, "invalid_grant");
        assert.equal(captured.rotations.length, 0);
        assert.equal(captured.createdAccessTokens.length, 0);
        assert.equal(family.revoked, false);
    });

    it("revokes a refresh family without fetching CIMD metadata", async function () {
        const family = createFamily();
        const { route, captured } = createHarness({
            family,
            fetchError: true
        });
        const res = createResponse();

        await route.revoke(revokeRequest(REFRESH_TOKEN), res);

        assert.equal(res.statusCode, 200);
        assert.deepStrictEqual(res.body, {});
        assert.equal(captured.clientFetches.length, 0);
        assert.deepStrictEqual(captured.revokedFamilies, [FAMILY_ID]);
    });

    it("revokes an access-token family without fetching CIMD metadata", async function () {
        const accessToken = "A".repeat(43);
        const accessRecord = {
            uid: 42,
            clientId: CLIENT_ID,
            familyId: FAMILY_ID
        };
        const { route, captured } = createHarness({
            fetchError: true,
            accessToken,
            accessRecord
        });
        const res = createResponse();

        await route.revoke(revokeRequest(accessToken), res);

        assert.equal(res.statusCode, 200);
        assert.deepStrictEqual(res.body, {});
        assert.equal(captured.clientFetches.length, 0);
        assert.deepStrictEqual(captured.revokedFamilies, [FAMILY_ID]);
        assert.deepStrictEqual(
            captured.revokedAccessTokens,
            [Tokens.hashToken(accessToken)]
        );
    });

    it("rejects requests without form URL-encoded content type", async function () {
        const { route, captured } = createHarness();
        const req = authorizationCodeRequest();
        req.headers["content-type"] = "application/json";
        const res = createResponse();

        await route.token(req, res);

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error, "invalid_request");
        assert.equal(captured.consumedCodes.length, 0);
    });

    it("rejects Authorization header authentication", async function () {
        const { route, captured } = createHarness();
        const req = authorizationCodeRequest();
        req.headers.authorization = "Bearer unexpected";
        const res = createResponse();

        await route.token(req, res);

        assert.equal(res.statusCode, 401);
        assert.equal(res.body.error, "invalid_client");
        assert.equal(captured.consumedCodes.length, 0);
    });

    it("rejects missing required token parameters", async function () {
        for (const body of [
            {
                client_id: CLIENT_ID,
                code: CODE,
                redirect_uri: REDIRECT_URI,
                code_verifier: VERIFIER
            },
            {
                grant_type: "authorization_code",
                code: CODE,
                redirect_uri: REDIRECT_URI,
                code_verifier: VERIFIER
            }
        ]) {
            const { route, captured } = createHarness();
            const res = createResponse();

            await route.token(createRequest(body), res);

            assert.equal(res.statusCode, 400);
            assert.equal(res.body.error, "invalid_request");
            assert.equal(captured.consumedCodes.length, 0);
        }
    });

    it("rejects array-valued duplicate form parameters", async function () {
        const { route, captured } = createHarness();
        const req = authorizationCodeRequest({
            client_id: [CLIENT_ID, CLIENT_ID]
        });
        const res = createResponse();

        await route.token(req, res);

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error, "invalid_request");
        assert.equal(captured.clientFetches.length, 0);
        assert.equal(captured.consumedCodes.length, 0);
    });

    it("rejects unsupported grant types", async function () {
        const { route, captured } = createHarness();
        const res = createResponse();

        await route.token(
            createRequest({
                grant_type: "client_credentials",
                client_id: CLIENT_ID
            }),
            res
        );

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error, "unsupported_grant_type");
        assert.equal(captured.clientFetches.length, 0);
        assert.equal(captured.consumedCodes.length, 0);
    });

    it("rejects an invalid client ID before fetching metadata", async function () {
        const { route, captured } = createHarness();
        const res = createResponse();

        await route.token(
            authorizationCodeRequest({
                client_id: "not-a-valid-client"
            }),
            res
        );

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error, "invalid_client");
        assert.equal(captured.clientFetches.length, 0);
        assert.equal(captured.consumedCodes.length, 0);
    });

    it("rejects token exchange when client metadata is unavailable", async function () {
        const { route, captured } = createHarness({
            fetchError: true
        });
        const res = createResponse();

        await route.token(authorizationCodeRequest(), res);

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.error, "invalid_client");
        assert.deepStrictEqual(captured.clientFetches, [CLIENT_ID]);
        assert.equal(captured.consumedCodes.length, 0);
    });

    it("fails after three unsuccessful refresh-family creation attempts", async function () {
        const { route, captured } = createHarness({
            familyCreationFails: true
        });
        const res = createResponse();

        await route.token(authorizationCodeRequest(), res);

        assert.equal(res.statusCode, 500);
        assert.equal(res.body.error, "server_error");
        assert.equal(captured.consumedCodes.length, 1);
        assert.equal(captured.createdFamilies.length, 3);
        assert.equal(captured.createdAccessTokens.length, 0);
        assert.equal(captured.revokedFamilies.length, 0);
        assert.equal(res.headers["Cache-Control"], "no-store");
        assert.equal(res.headers.Pragma, "no-cache");
    });

    it("returns successful revocation for an unknown token", async function () {
        const { route, captured } = createHarness();
        const res = createResponse();

        await route.revoke(
            revokeRequest("unknown-token"),
            res
        );

        assert.equal(res.statusCode, 200);
        assert.deepStrictEqual(res.body, {});
        assert.equal(captured.revokedFamilies.length, 0);
        assert.equal(captured.revokedAccessTokens.length, 0);
        assert.equal(res.headers["Cache-Control"], "no-store");
        assert.equal(res.headers.Pragma, "no-cache");
    });

    it("does not revoke a refresh family belonging to another client", async function () {
        const family = createFamily();
        family.clientId = "https://other.example.com/metadata.json";

        const { route, captured } = createHarness({ family });
        const res = createResponse();

        await route.revoke(revokeRequest(REFRESH_TOKEN), res);

        assert.equal(res.statusCode, 200);
        assert.deepStrictEqual(res.body, {});
        assert.equal(captured.revokedFamilies.length, 0);
        assert.equal(family.revoked, false);
    });

    it("does not revoke an already revoked refresh family again", async function () {
        const family = createFamily();
        family.revoked = true;

        const { route, captured } = createHarness({ family });
        const res = createResponse();

        await route.revoke(revokeRequest(REFRESH_TOKEN), res);

        assert.equal(res.statusCode, 200);
        assert.deepStrictEqual(res.body, {});
        assert.deepStrictEqual(captured.revokedFamilies, [FAMILY_ID]);
        assert.equal(family.revoked, true);
    });

    it("does not revoke an access token belonging to another client", async function () {
        const accessToken = "A".repeat(43);
        const accessRecord = {
            uid: 42,
            clientId: "https://other.example.com/metadata.json",
            familyId: FAMILY_ID
        };

        const { route, captured } = createHarness({
            accessToken,
            accessRecord
        });
        const res = createResponse();

        await route.revoke(revokeRequest(accessToken), res);

        assert.equal(res.statusCode, 200);
        assert.deepStrictEqual(res.body, {});
        assert.equal(captured.revokedFamilies.length, 0);
        assert.equal(captured.revokedAccessTokens.length, 0);
    });

});
