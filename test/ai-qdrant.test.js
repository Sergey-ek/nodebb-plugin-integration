"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("mocha");
const proxyquire = require("proxyquire").noCallThru();

function loadQdrant(options = {}) {
    const settings = {
        qdrantUrl: "http://qdrant:6333",
        collection: "nodebb_knowledge",
        embeddingDimensions: 3,
        ...options.settings
    };

    const calls = {
        constructors: [],
        collectionExists: [],
        createCollection: [],
        getCollection: [],
        count: [],
        upsert: [],
        query: [],
        delete: [],
        overwritePayload: [],
        deleteCollection: [],
        scroll: []
    };

    const behavior = {
        exists: true,
        collectionInfo: {
            config: {
                params: {
                    vectors: {
                        size: 3,
                        distance: "Cosine"
                    }
                }
            }
        },
        queryResult: {
            points: [{ id: "point-1", score: 0.9 }]
        },
        countResult: {
            count: 42
        },
        ...options.behavior
    };

    class MockQdrantClient {
        constructor(config) {
            this.config = config;
            calls.constructors.push(config);
        }

        async collectionExists(collection) {
            calls.collectionExists.push(collection);

            if (behavior.collectionExistsError) {
                throw behavior.collectionExistsError;
            }

            return { exists: behavior.exists };
        }

        async createCollection(collection, config) {
            calls.createCollection.push({ collection, config });

            if (behavior.createCollectionError) {
                throw behavior.createCollectionError;
            }

            return true;
        }

        async getCollection(collection) {
            calls.getCollection.push(collection);

            if (behavior.getCollectionError) {
                throw behavior.getCollectionError;
            }

            return behavior.collectionInfo;
        }

        async count(collection, params) {
            calls.count.push({ collection, params });

            if (behavior.countError) {
                throw behavior.countError;
            }

            return behavior.countResult;
        }

        async upsert(collection, params) {
            calls.upsert.push({ collection, params });

            if (behavior.upsertError) {
                throw behavior.upsertError;
            }

            return true;
        }

        async query(collection, params) {
            calls.query.push({ collection, params });

            if (behavior.queryError) {
                throw behavior.queryError;
            }

            return behavior.queryResult;
        }

        async delete(collection, params) {
            calls.delete.push({ collection, params });

            if (behavior.deleteError) {
                throw behavior.deleteError;
            }

            return true;
        }

        async overwritePayload(collection, params) {
            calls.overwritePayload.push({ collection, params });

            if (behavior.overwritePayloadError) {
                throw behavior.overwritePayloadError;
            }

            return true;
        }

        async deleteCollection(collection) {
            calls.deleteCollection.push(collection);

            if (behavior.deleteCollectionError) {
                throw behavior.deleteCollectionError;
            }

            return true;
        }

        async scroll(collection, params) {
            calls.scroll.push({ collection, params });

            if (behavior.scrollError) {
                throw behavior.scrollError;
            }

            return behavior.scrollResult || {
                points: [],
                next_page_offset: null
            };
        }
    }

    const Qdrant = proxyquire("../src/ai/qdrant", {
        "@qdrant/js-client-rest": {
            QdrantClient: MockQdrantClient
        },
        "../config": {
            get: async () => settings
        }
    });

    return { Qdrant, calls, settings, behavior };
}

describe("AI Qdrant client", () => {
    describe("getClient()", () => {
        it("creates a client with the configured URL and timeout", async () => {
            const { Qdrant, calls } = loadQdrant();

            const client = await Qdrant.getClient();

            assert.ok(client);
            assert.equal(calls.constructors.length, 1);
            assert.deepEqual(calls.constructors[0], {
                url: "http://qdrant:6333",
                timeout: 30000
            });
        });

        it("reuses the client when the URL is unchanged", async () => {
            const { Qdrant, calls } = loadQdrant();

            const first = await Qdrant.getClient();
            const second = await Qdrant.getClient();

            assert.equal(first, second);
            assert.equal(calls.constructors.length, 1);
        });

        it("creates a new client when the URL changes", async () => {
            const { Qdrant, calls, settings } = loadQdrant();

            const first = await Qdrant.getClient();

            settings.qdrantUrl = "http://qdrant-new:6333";

            const second = await Qdrant.getClient();

            assert.notEqual(first, second);
            assert.equal(calls.constructors.length, 2);
            assert.equal(calls.constructors[1].url, "http://qdrant-new:6333");
        });

        it("rejects when the URL is not configured", async () => {
            const { Qdrant, calls } = loadQdrant({
                settings: { qdrantUrl: "" }
            });

            await assert.rejects(
                Qdrant.getClient(),
                /Qdrant URL is not configured/
            );

            assert.equal(calls.constructors.length, 0);
        });
    });

    describe("countPosts()", () => {
        it("counts only post points using an exact filtered count", async () => {
            const { Qdrant, calls } = loadQdrant();

            const result = await Qdrant.countPosts("nodebb_knowledge");

            assert.equal(result, 42);
            assert.deepEqual(calls.count, [{
                collection: "nodebb_knowledge",
                params: {
                    exact: true,
                    filter: {
                        must: [{
                            key: "type",
                            match: { value: "post" }
                        }]
                    }
                }
            }]);
        });

        it("returns null when the collection does not exist", async () => {
            const { Qdrant, calls } = loadQdrant({
                behavior: { exists: false }
            });

            const result = await Qdrant.countPosts("missing_collection");

            assert.equal(result, null);
            assert.equal(calls.count.length, 0);
        });

        it("propagates Qdrant count errors", async () => {
            const error = new Error("count failed");
            const { Qdrant } = loadQdrant({
                behavior: { countError: error }
            });

            await assert.rejects(
                Qdrant.countPosts("nodebb_knowledge"),
                err => err === error
            );
        });
    });

    describe("collection lifecycle", () => {
        it("returns collection information when the collection exists", async () => {
            const { Qdrant, calls, behavior } = loadQdrant();

            const result = await Qdrant.getCollectionInfo("nodebb_knowledge");

            assert.equal(result, behavior.collectionInfo);
            assert.deepEqual(calls.getCollection, ["nodebb_knowledge"]);
        });

        it("returns null when the collection does not exist", async () => {
            const { Qdrant, calls } = loadQdrant({
                behavior: { exists: false }
            });

            const result = await Qdrant.getCollectionInfo("missing_collection");

            assert.equal(result, null);
            assert.equal(calls.getCollection.length, 0);
        });

        it("creates a collection with the requested dimensions", async () => {
            const { Qdrant, calls } = loadQdrant({
                behavior: { exists: false }
            });

            await Qdrant.createCollection("migration_target", 1536);

            assert.deepEqual(calls.createCollection, [{
                collection: "migration_target",
                config: {
                    vectors: {
                        size: 1536,
                        distance: "Cosine"
                    }
                }
            }]);
        });

        it("rejects creating a collection that already exists", async () => {
            const { Qdrant, calls } = loadQdrant();

            await assert.rejects(
                Qdrant.createCollection("nodebb_knowledge", 3),
                /already exists/
            );

            assert.equal(calls.createCollection.length, 0);
        });

        it("rejects invalid collection dimensions", async () => {
            const { Qdrant, calls } = loadQdrant({
                behavior: { exists: false }
            });

            await assert.rejects(
                Qdrant.createCollection("migration_target", 0),
                /positive integer/
            );

            assert.equal(calls.createCollection.length, 0);
        });

        it("deletes an existing collection", async () => {
            const { Qdrant, calls } = loadQdrant();

            const result = await Qdrant.deleteCollection("old_collection");

            assert.equal(result, true);
            assert.deepEqual(calls.deleteCollection, ["old_collection"]);
        });

        it("does nothing when deleting a missing collection", async () => {
            const { Qdrant, calls } = loadQdrant({
                behavior: { exists: false }
            });

            const result = await Qdrant.deleteCollection("missing_collection");

            assert.equal(result, false);
            assert.equal(calls.deleteCollection.length, 0);
        });
    });

    describe("ensureCollection()", () => {
        it("creates a missing collection with configured vector parameters", async () => {
            const { Qdrant, calls } = loadQdrant({
                behavior: { exists: false }
            });

            await Qdrant.ensureCollection();

            assert.deepEqual(calls.collectionExists, ["nodebb_knowledge"]);
            assert.deepEqual(calls.createCollection, [{
                collection: "nodebb_knowledge",
                config: {
                    vectors: {
                        size: 3,
                        distance: "Cosine"
                    }
                }
            }]);

            assert.equal(calls.getCollection.length, 0);
        });

        it("validates an explicitly selected collection and dimension", async () => {
            const { Qdrant, calls, behavior } = loadQdrant({
                behavior: {
                    collectionInfo: {
                        config: {
                            params: {
                                vectors: {
                                    size: 1536,
                                    distance: "Cosine"
                                }
                            }
                        }
                    }
                }
            });

            await Qdrant.ensureCollection({
                collection: "migration_target",
                dimensions: 1536
            });

            assert.deepEqual(calls.collectionExists, ["migration_target"]);
            assert.deepEqual(calls.getCollection, ["migration_target"]);
            assert.equal(behavior.collectionInfo.config.params.vectors.size, 1536);
        });

        it("accepts an existing compatible collection", async () => {
            const { Qdrant, calls } = loadQdrant();

            await Qdrant.ensureCollection();

            assert.deepEqual(calls.collectionExists, ["nodebb_knowledge"]);
            assert.deepEqual(calls.getCollection, ["nodebb_knowledge"]);
            assert.equal(calls.createCollection.length, 0);
        });

        it("rejects an existing collection with a different dimension", async () => {
            const { Qdrant } = loadQdrant({
                behavior: {
                    collectionInfo: {
                        config: {
                            params: {
                                vectors: {
                                    size: 1536,
                                    distance: "Cosine"
                                }
                            }
                        }
                    }
                }
            });

            await assert.rejects(
                Qdrant.ensureCollection(),
                /incompatible vector configuration/
            );
        });

        it("rejects an existing collection with a different distance", async () => {
            const { Qdrant } = loadQdrant({
                behavior: {
                    collectionInfo: {
                        config: {
                            params: {
                                vectors: {
                                    size: 3,
                                    distance: "Dot"
                                }
                            }
                        }
                    }
                }
            });

            await assert.rejects(
                Qdrant.ensureCollection(),
                /incompatible vector configuration/
            );
        });

        it("rejects a collection with named vectors instead of the default vector", async () => {
            const { Qdrant } = loadQdrant({
                behavior: {
                    collectionInfo: {
                        config: {
                            params: {
                                vectors: {
                                    text: {
                                        size: 3,
                                        distance: "Cosine"
                                    }
                                }
                            }
                        }
                    }
                }
            });

            await assert.rejects(
                Qdrant.ensureCollection(),
                /incompatible vector configuration/
            );
        });

        it("propagates collection creation errors", async () => {
            const error = new Error("create failed");
            const { Qdrant } = loadQdrant({
                behavior: {
                    exists: false,
                    createCollectionError: error
                }
            });

            await assert.rejects(
                Qdrant.ensureCollection(),
                err => err === error
            );
        });

        it("propagates collection lookup errors", async () => {
            const error = new Error("lookup failed");
            const { Qdrant } = loadQdrant({
                behavior: { getCollectionError: error }
            });

            await assert.rejects(
                Qdrant.ensureCollection(),
                err => err === error
            );
        });
    });

    describe("upsert()", () => {
        it("sends points to the configured collection and waits for completion", async () => {
            const { Qdrant, calls } = loadQdrant();
            const points = [{ id: "point-1", vector: [0.1, 0.2, 0.3] }];

            await Qdrant.upsert(points);

            assert.deepEqual(calls.upsert, [{
                collection: "nodebb_knowledge",
                params: {
                    wait: true,
                    points
                }
            }]);
        });

        it("writes to an explicitly selected migration collection", async () => {
            const { Qdrant, calls } = loadQdrant();
            const points = [{ id: "migration-point", vector: [0, 0, 0] }];

            await Qdrant.upsert(points, {
                collection: "migration_target",
                dimensions: 1536
            });

            assert.equal(calls.upsert[0].collection, "migration_target");
            assert.deepEqual(calls.upsert[0].params.points, points);
        });

        it("does nothing for an empty array", async () => {
            const { Qdrant, calls } = loadQdrant();

            await Qdrant.upsert([]);

            assert.equal(calls.constructors.length, 0);
            assert.equal(calls.upsert.length, 0);
        });

        it("does nothing for a non-array input", async () => {
            const { Qdrant, calls } = loadQdrant();

            await Qdrant.upsert(null);

            assert.equal(calls.constructors.length, 0);
            assert.equal(calls.upsert.length, 0);
        });

        it("propagates Qdrant errors", async () => {
            const error = new Error("upsert failed");
            const { Qdrant } = loadQdrant({
                behavior: { upsertError: error }
            });

            await assert.rejects(
                Qdrant.upsert([{ id: "point-1" }]),
                err => err === error
            );
        });
    });

    describe("search()", () => {
        it("queries the configured collection with the expected parameters", async () => {
            const { Qdrant, calls, behavior } = loadQdrant();
            const vector = [0.1, 0.2, 0.3];

            const result = await Qdrant.search(vector, 10);

            assert.deepEqual(result, behavior.queryResult.points);
            assert.deepEqual(calls.query, [{
                collection: "nodebb_knowledge",
                params: {
                    query: vector,
                    limit: 10,
                    with_payload: true,
                    with_vector: false
                }
            }]);
        });

        it("uses the default limit when omitted", async () => {
            const { Qdrant, calls } = loadQdrant();

            await Qdrant.search([0.1, 0.2, 0.3]);

            assert.equal(calls.query[0].params.limit, 20);
        });

        it("rejects a non-array vector", async () => {
            const { Qdrant, calls } = loadQdrant();

            await assert.rejects(
                Qdrant.search("invalid"),
                /Search vector must be an array/
            );

            assert.equal(calls.constructors.length, 0);
        });

        it("rejects a vector with an incorrect dimension", async () => {
            const { Qdrant, calls } = loadQdrant();

            await assert.rejects(
                Qdrant.search([0.1, 0.2]),
                /Search vector dimension mismatch/
            );

            assert.equal(calls.constructors.length, 0);
        });

        it("returns an empty array when the collection does not exist", async () => {
            const { Qdrant, calls } = loadQdrant({
                behavior: { exists: false }
            });

            const result = await Qdrant.search([0.1, 0.2, 0.3]);

            assert.deepEqual(result, []);
            assert.equal(calls.query.length, 0);
        });

        it("returns an empty array when the response has no points array", async () => {
            const { Qdrant } = loadQdrant({
                behavior: { queryResult: {} }
            });

            const result = await Qdrant.search([0.1, 0.2, 0.3]);

            assert.deepEqual(result, []);
        });

        it("propagates query errors", async () => {
            const error = new Error("query failed");
            const { Qdrant } = loadQdrant({
                behavior: { queryError: error }
            });

            await assert.rejects(
                Qdrant.search([0.1, 0.2, 0.3]),
                err => err === error
            );
        });
    });

    describe("deletePoints()", () => {
        it("deletes point IDs and waits for completion", async () => {
            const { Qdrant, calls } = loadQdrant();
            const ids = ["point-1", "point-2"];

            await Qdrant.deletePoints(ids);

            assert.deepEqual(calls.delete, [{
                collection: "nodebb_knowledge",
                params: {
                    wait: true,
                    points: ids
                }
            }]);
        });

        it("deletes IDs from an explicitly selected collection", async () => {
            const { Qdrant, calls } = loadQdrant();

            await Qdrant.deletePoints(["point-1"], {
                collection: "migration_target",
                dimensions: 1536
            });

            assert.equal(calls.delete[0].collection, "migration_target");
            assert.deepEqual(calls.delete[0].params.points, ["point-1"]);
        });

        it("does nothing for an empty array", async () => {
            const { Qdrant, calls } = loadQdrant();

            await Qdrant.deletePoints([]);

            assert.equal(calls.constructors.length, 0);
            assert.equal(calls.delete.length, 0);
        });

        it("does nothing for a non-array input", async () => {
            const { Qdrant, calls } = loadQdrant();

            await Qdrant.deletePoints(null);

            assert.equal(calls.constructors.length, 0);
            assert.equal(calls.delete.length, 0);
        });

        it("does nothing when the collection does not exist", async () => {
            const { Qdrant, calls } = loadQdrant({
                behavior: { exists: false }
            });

            await Qdrant.deletePoints(["point-1"]);

            assert.equal(calls.delete.length, 0);
        });

        it("propagates deletion errors", async () => {
            const error = new Error("delete failed");
            const { Qdrant } = loadQdrant({
                behavior: { deleteError: error }
            });

            await assert.rejects(
                Qdrant.deletePoints(["point-1"]),
                err => err === error
            );
        });
    });

    describe("deleteByFilter()", () => {
        it("deletes points using the supplied filter", async () => {
            const { Qdrant, calls } = loadQdrant();
            const filter = {
                must: [{
                    key: "type",
                    match: { value: "post" }
                }]
            };

            await Qdrant.deleteByFilter(filter);

            assert.deepEqual(calls.delete, [{
                collection: "nodebb_knowledge",
                params: {
                    wait: true,
                    filter
                }
            }]);
        });

        it("rejects null filters", async () => {
            const { Qdrant, calls } = loadQdrant();

            await assert.rejects(
                Qdrant.deleteByFilter(null),
                /Qdrant filter is required/
            );

            assert.equal(calls.constructors.length, 0);
        });

        it("rejects array filters", async () => {
            const { Qdrant, calls } = loadQdrant();

            await assert.rejects(
                Qdrant.deleteByFilter([]),
                /Qdrant filter is required/
            );

            assert.equal(calls.constructors.length, 0);
        });

        it("rejects primitive filters", async () => {
            const { Qdrant, calls } = loadQdrant();

            await assert.rejects(
                Qdrant.deleteByFilter("invalid"),
                /Qdrant filter is required/
            );

            assert.equal(calls.constructors.length, 0);
        });

        it("does nothing when the collection does not exist", async () => {
            const { Qdrant, calls } = loadQdrant({
                behavior: { exists: false }
            });

            await Qdrant.deleteByFilter({ must: [] });

            assert.equal(calls.delete.length, 0);
        });
    });
});


describe("Qdrant overwritePayload()", () => {
    it("overwrites payload for existing points without touching vectors", async () => {
        const { Qdrant, calls } = loadQdrant();
        const payload = {
            type: "post",
            pid: 10,
            tid: 20,
            uid: 2,
            cid: 3,
            timestamp: 1700000000000,
            title: "Updated title",
            url: "/post/10"
        };

        const result = await Qdrant.overwritePayload(
            ["point-1"],
            payload,
            { collection: "nodebb_knowledge" }
        );

        assert.equal(result, true);
        assert.equal(calls.overwritePayload.length, 1);
        assert.deepEqual(calls.overwritePayload[0], {
            collection: "nodebb_knowledge",
            params: {
                wait: true,
                points: ["point-1"],
                payload
            }
        });
        assert.equal(calls.upsert.length, 0);
        assert.equal(calls.delete.length, 0);
    });

    it("rejects invalid point IDs and payloads", async () => {
        const { Qdrant } = loadQdrant();

        await assert.rejects(
            Qdrant.overwritePayload([], {}),
            /non-empty array/
        );

        await assert.rejects(
            Qdrant.overwritePayload(["point-1"], []),
            /must be an object/
        );
    });

    it("does not overwrite payload when the collection is missing", async () => {
        const { Qdrant, calls } = loadQdrant({
            behavior: { exists: false }
        });

        const result = await Qdrant.overwritePayload(
            ["point-1"],
            { pid: 10 }
        );

        assert.equal(result, false);
        assert.equal(calls.overwritePayload.length, 0);
    });
});
