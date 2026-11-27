"use strict";

const assert = require("node:assert/strict");
const { describe, it, afterEach } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();

const previousNodebb = global.nodebb;

afterEach(() => {
    if (previousNodebb === undefined) {
        delete global.nodebb;
    } else {
        global.nodebb = previousNodebb;
    }
});

function createHarness(options = {}) {
    const captured = {
        uid: null,
        enabled: null,
        revokedUid: null,
        revokedClientId: null,
        listedUid: null,
        accessUid: null
    };

    const User = {
        async getUserField(uid, field) {
            assert.equal(field, "userslug");
            return options.userslug || (uid === 42 ? "akant" : "other");
        }
    };

    global.nodebb = {
        require: () => User
    };

    const storage = {
        async setUserAccess(uid, enabled) {
            captured.uid = uid;
            captured.enabled = enabled;
        },

        async listClientGrants(uid) {
            captured.listedUid = uid;
            return [];
        },

        async getUserAccess(uid) {
            captured.accessUid = uid;
            return { enabled: false };
        },

        async revokeClientGrant(uid, clientId) {
            captured.revokedUid = uid;
            captured.revokedClientId = clientId;
        },

        ...options.storage
    };

    const route = proxyquire("../src/routes/oauth-clients", {
        "../oauth/storage/runtime": {
            get: () => storage
        },
        "../i18n": {
            translate: async (req, res, key) => key
        }
    });

    const response = {
        statusCode: 200,
        redirectCode: null,
        redirectUrl: null,
        renderedView: null,
        renderedData: null,
        body: null,

        status(code) {
            this.statusCode = code;
            return this;
        },

        render(view, data) {
            this.renderedView = view;
            this.renderedData = data;
            return this;
        },

        send(body) {
            this.body = body;
            return this;
        },

        redirect(code, url) {
            this.redirectCode = code;
            this.redirectUrl = url;
            return this;
        }
    };

    const request = {
        uid: 42,
        params: { userslug: "akant" },
        body: { enabled: "false" },
        originalUrl: "/user/akant/integration/access"
    };

    return { route, captured, request, response };
}

describe("OAuth connected applications access route", () => {
    it("allows the profile owner to disable MCP access", async () => {
        const { route, captured, request, response } = createHarness();

        await route.setAccess(request, response);

        assert.equal(captured.uid, 42);
        assert.equal(captured.enabled, false);
        assert.equal(response.redirectCode, 303);
        assert.equal(response.redirectUrl, "/user/akant/integration");
    });

    it("allows the profile owner to enable MCP access", async () => {
        const { route, captured, request, response } = createHarness();

        request.body.enabled = "true";

        await route.setAccess(request, response);

        assert.equal(captured.uid, 42);
        assert.equal(captured.enabled, true);
        assert.equal(response.redirectCode, 303);
    });

    it("rejects attempts to change another user's access", async () => {
        const { route, captured, request, response } = createHarness();

        request.params.userslug = "other";

        await route.setAccess(request, response);

        assert.equal(response.statusCode, 403);
        assert.equal(response.renderedView, "403");
        assert.equal(captured.uid, null);
    });

    it("rejects invalid access values", async () => {
        const { route, captured, request, response } = createHarness();

        request.body.enabled = "yes";

        await route.setAccess(request, response);

        assert.equal(response.statusCode, 400);
        assert.equal(response.body, "Invalid access state");
        assert.equal(captured.uid, null);
    });

    it("rejects requests without an authenticated user", async () => {
        const { route, captured, request, response } = createHarness();

        request.uid = 0;

        await route.setAccess(request, response);

        assert.equal(response.statusCode, 403);
        assert.equal(response.renderedView, "403");
        assert.equal(captured.uid, null);
    });

    it("renders connected applications for the profile owner", async () => {
        const { route, captured, request, response } = createHarness({
            storage: {
                async listClientGrants(uid) {
                    captured.listedUid = uid;
                    return [
                        {
                            clientId: "client-1",
                            clientName: "Desktop App",
                            enabled: true
                        },
                        {
                            clientId: "client-2",
                            clientName: "",
                            enabled: false
                        }
                    ];
                },
                async getUserAccess(uid) {
                    captured.accessUid = uid;
                    return { enabled: true };
                }
            }
        });

        await route.render(request, response);

        assert.equal(captured.listedUid, 42);
        assert.equal(captured.accessUid, 42);
        assert.equal(response.renderedView, "account/integration");
        assert.equal(response.renderedData.title, "account-title");
        assert.equal(response.renderedData.userslug, "akant");
        assert.equal(response.renderedData.userAccessEnabled, true);
        assert.deepEqual(response.renderedData.grants, [
            {
                clientId: "client-1",
                clientName: "Desktop App",
                enabled: true
            },
            {
                clientId: "client-2",
                clientName: "client-2",
                enabled: false
            }
        ]);
    });

    it("renders disabled access when the stored value is not strictly true", async () => {
        const { route, request, response } = createHarness({
            storage: {
                async getUserAccess() {
                    return { enabled: 1 };
                },
                async listClientGrants() {
                    return [
                        {
                            clientId: "client-1",
                            clientName: "Test App",
                            enabled: 1
                        }
                    ];
                }
            }
        });

        await route.render(request, response);

        assert.equal(response.renderedData.userAccessEnabled, false);
        assert.equal(response.renderedData.grants[0].enabled, false);
    });

    it("rejects attempts to view another user's connected applications", async () => {
        const { route, request, response } = createHarness();

        request.params.userslug = "other";

        await route.render(request, response);

        assert.equal(response.statusCode, 403);
        assert.equal(response.renderedView, "403");
        assert.equal(response.renderedData.title, "error-forbidden");
    });

    it("renders an error when loading connected applications fails", async () => {
        const { route, request, response } = createHarness({
            storage: {
                async listClientGrants() {
                    throw new Error("storage failure");
                }
            }
        });

        await route.render(request, response);

        assert.equal(response.statusCode, 500);
        assert.equal(response.renderedView, "500");
        assert.equal(response.renderedData.title, "error-integration");
    });

    it("allows the profile owner to revoke a connected application", async () => {
        const { route, captured, request, response } = createHarness();

        request.body = { clientId: "desktop-client" };
        request.originalUrl = "/user/akant/integration/revoke";

        await route.revoke(request, response);

        assert.equal(captured.revokedUid, 42);
        assert.equal(captured.revokedClientId, "desktop-client");
        assert.equal(response.redirectCode, 303);
        assert.equal(response.redirectUrl, "/user/akant/integration");
    });

    it("rejects revocation without a client ID", async () => {
        const { route, captured, request, response } = createHarness();

        request.body = {};

        await route.revoke(request, response);

        assert.equal(response.statusCode, 400);
        assert.equal(response.body, "Invalid client ID");
        assert.equal(captured.revokedUid, null);
    });

    it("rejects revocation with a non-string client ID", async () => {
        const { route, captured, request, response } = createHarness();

        request.body = { clientId: 123 };

        await route.revoke(request, response);

        assert.equal(response.statusCode, 400);
        assert.equal(response.body, "Invalid client ID");
        assert.equal(captured.revokedUid, null);
    });

    it("rejects attempts to revoke another user's connected application", async () => {
        const { route, captured, request, response } = createHarness();

        request.params.userslug = "other";
        request.body = { clientId: "desktop-client" };

        await route.revoke(request, response);

        assert.equal(response.statusCode, 403);
        assert.equal(response.renderedView, "403");
        assert.equal(captured.revokedUid, null);
    });

    it("renders an error when revoking a connected application fails", async () => {
        const { route, request, response } = createHarness({
            storage: {
                async revokeClientGrant() {
                    throw new Error("storage failure");
                }
            }
        });

        request.body = { clientId: "desktop-client" };

        await route.revoke(request, response);

        assert.equal(response.statusCode, 500);
        assert.equal(response.renderedView, "500");
        assert.equal(response.renderedData.title, "error-integration");
    });
});
