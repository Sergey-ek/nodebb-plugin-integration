"use strict";

const assert = require("node:assert/strict");
const proxyquire = require("proxyquire").noCallThru();

let originalNodebb;

describe("routes index", function () {
    beforeEach(function () {
        originalNodebb = global.nodebb;
    });

    afterEach(function () {
        if (originalNodebb === undefined) {
            delete global.nodebb;
        } else {
            global.nodebb = originalNodebb;
        }
    });

    function createHarness(options = {}) {
        const calls = {
            get: [],
            post: [],
            setupPageRoute: [],
            setupAdminPageRoute: []
        };

        const handlers = {
            apiSearch: function apiSearch() {},
            internalAuth: function internalAuth() {},
            internalInfo: function internalInfo() {},
            internalValidate: function internalValidate() {},
            internalPost: function internalPost() {},
            internalTopic: function internalTopic() {},
            internalUser: function internalUser() {},
            internalSearch: function internalSearch() {},
            internalCreateTopic: function internalCreateTopic() {},
            internalDeleteTopic: function internalDeleteTopic() {},
            internalRestoreTopic: function internalRestoreTopic() {},
            internalListTopics: function internalListTopics() {},
            internalCreatePost: function internalCreatePost() {},
            internalEditPost: function internalEditPost() {},
            internalDeletePost: function internalDeletePost() {},
            internalRestorePost: function internalRestorePost() {},
            internalDeleteUserPosts: function internalDeleteUserPosts() {},
            internalListPosts: function internalListPosts() {},
            renderAdmin: function renderAdmin() {}
        };

        const aiHandlers = {
            auth: function aiAuth() {},
            models: function models() {},
            chatCompletions: function chatCompletions() {}
        };

        const oauthHandlers = {
            authorizationServerMetadata: function authorizationServerMetadata() {},
            protectedResourceMetadata: function protectedResourceMetadata() {},
            authorize: function authorize() {},
            consent: function consent() {},
            consentDecision: function consentDecision() {},
            token: function token() {},
            revoke: function revoke() {}
        };

        const clientHandlers = {
            render: function renderClients() {},
            setAccess: function setAccess() {},
            revoke: function revokeClient() {}
        };

        const middleware = {};
        [
            "pluginHooks",
            "buildHeader",
            "applyCSRF",
            "ensureLoggedIn",
            "exposeUid",
            "canViewUsers",
            "buildAccountData",
            "noIndexRemoteUser",
            "checkAccountPermissions"
        ].forEach((name) => {
            middleware[name] = function middlewareStub() {};
        });

        const helpers = {
            setupPageRoute: function (...args) {
                calls.setupPageRoute.push(args);
            },
            setupAdminPageRoute: function (...args) {
                calls.setupAdminPageRoute.push(args);
            }
        };

        global.nodebb = {
            require: function (moduleName) {
                assert.equal(moduleName, "./src/routes/helpers");
                return options.helpers || helpers;
            }
        };

        const router = {
            get: function (...args) {
                calls.get.push(args);
            },
            post: function (...args) {
                calls.post.push(args);
            }
        };

        const routes = proxyquire("../src/routes", {
            "./api": handlers,
            "./ai-api": aiHandlers,
            "./oauth": oauthHandlers,
            "./oauth-clients": clientHandlers
        });

        return {
            routes,
            router,
            middleware,
            helpers,
            calls,
            handlers,
            oauthHandlers,
            clientHandlers
        };
    }

    it("registers the profile page with the expected middleware order", function () {
        const h = createHarness();

        h.routes.init(h.router, h.middleware);

        assert.equal(h.calls.setupPageRoute.length, 1);

        const [router, path, middleware, handler] = h.calls.setupPageRoute[0];

        assert.equal(router, h.router);
        assert.equal(path, "/user/:userslug/integration");
        assert.deepEqual(middleware, [
            h.middleware.exposeUid,
            h.middleware.canViewUsers,
            h.middleware.buildAccountData,
            h.middleware.noIndexRemoteUser,
            h.middleware.ensureLoggedIn,
            h.middleware.checkAccountPermissions
        ]);
        assert.equal(handler, h.clientHandlers.render);
    });

    it("registers the access POST route with CSRF and login middleware", function () {
        const h = createHarness();

        h.routes.init(h.router, h.middleware);

        const route = h.calls.post.find(
            args => args[0] === "/user/:userslug/integration/access"
        );

        assert.ok(route, "access route should be registered");
        assert.equal(route.length, 4);
        assert.equal(route[1], h.middleware.applyCSRF);
        assert.equal(route[2], h.middleware.ensureLoggedIn);
        assert.equal(route[3], h.clientHandlers.setAccess);
    });

    it("registers the revoke POST route with CSRF and login middleware", function () {
        const h = createHarness();

        h.routes.init(h.router, h.middleware);

        const route = h.calls.post.find(
            args => args[0] === "/user/:userslug/integration/revoke"
        );

        assert.ok(route, "revoke route should be registered");
        assert.equal(route.length, 4);
        assert.equal(route[1], h.middleware.applyCSRF);
        assert.equal(route[2], h.middleware.ensureLoggedIn);
        assert.equal(route[3], h.clientHandlers.revoke);
    });

    it("rejects missing router or middleware", function () {
        const h = createHarness();

        assert.throws(
            () => h.routes.init(null, h.middleware),
            /Router middleware unavailable/
        );

        assert.throws(
            () => h.routes.init(h.router, null),
            /Router middleware unavailable/
        );
    });

    it("rejects missing pluginHooks middleware", function () {
        const h = createHarness();
        delete h.middleware.pluginHooks;

        assert.throws(
            () => h.routes.init(h.router, h.middleware),
            /pluginHooks middleware unavailable/
        );
    });

    it("rejects missing setupAdminPageRoute helper", function () {
        const h = createHarness({
            helpers: {
                setupPageRoute: function () {}
            }
        });

        assert.throws(
            () => h.routes.init(h.router, h.middleware),
            /setupAdminPageRoute unavailable/
        );
    });
});
