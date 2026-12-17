"use strict";

const { QdrantClient } = require("@qdrant/js-client-rest");
const Config = require("../config");

let client = null;
let clientUrl = null;

async function getClient() {
    const settings = await Config.get();

    if (!settings.qdrantUrl) {
        throw new Error("Qdrant URL is not configured");
    }

    if (client && clientUrl === settings.qdrantUrl) {
        return client;
    }

    client = new QdrantClient({
        url: settings.qdrantUrl,
        timeout: 30000
    });

    clientUrl = settings.qdrantUrl;

    return client;
}

function validateCollection(collection) {
    if (typeof collection !== "string" || !collection.trim()) {
        throw new TypeError("Qdrant collection name is required");
    }

    return collection.trim();
}

function validateDimensions(dimensions) {
    if (!Number.isSafeInteger(dimensions) || dimensions < 1) {
        throw new TypeError("Qdrant dimensions must be a positive integer");
    }

    return dimensions;
}

async function resolveTarget(options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
        throw new TypeError("Qdrant options must be an object");
    }

    const settings = await Config.get();

    return {
        collection: validateCollection(
            options.collection ?? settings.collection
        ),
        dimensions: validateDimensions(
            options.dimensions ?? settings.embeddingDimensions
        )
    };
}

async function collectionExists(qdrant, collection) {
    const result = await qdrant.collectionExists(collection);
    return result.exists === true;
}

async function countPosts(collection) {
    const name = validateCollection(collection);
    const qdrant = await getClient();

    if (!(await collectionExists(qdrant, name))) {
        return null;
    }

    const result = await qdrant.count(name, {
        exact: true,
        filter: {
            must: [
                {
                    key: "type",
                    match: { value: "post" }
                }
            ]
        }
    });

    return Number.isSafeInteger(result.count) ? result.count : 0;
}

async function getCollectionInfo(collection) {
    const name = validateCollection(collection);
    const qdrant = await getClient();

    if (!(await collectionExists(qdrant, name))) {
        return null;
    }

    return qdrant.getCollection(name);
}

async function createCollection(collection, dimensions) {
    const name = validateCollection(collection);
    const size = validateDimensions(dimensions);
    const qdrant = await getClient();

    if (await collectionExists(qdrant, name)) {
        throw new Error(`Qdrant collection already exists: ${name}`);
    }

    await qdrant.createCollection(name, {
        vectors: {
            size,
            distance: "Cosine"
        }
    });

    return true;
}

async function deleteCollection(collection) {
    const name = validateCollection(collection);
    const qdrant = await getClient();

    if (!(await collectionExists(qdrant, name))) {
        return false;
    }

    await qdrant.deleteCollection(name);
    return true;
}

async function ensureCollection(options = {}) {
    const target = await resolveTarget(options);
    const qdrant = await getClient();

    if (!(await collectionExists(qdrant, target.collection))) {
        await qdrant.createCollection(target.collection, {
            vectors: {
                size: target.dimensions,
                distance: "Cosine"
            }
        });

        return;
    }

    const info = await qdrant.getCollection(target.collection);
    const vectors = info.config?.params?.vectors;

    if (
        !vectors ||
        typeof vectors.size !== "number" ||
        vectors.size !== target.dimensions ||
        vectors.distance !== "Cosine"
    ) {
        throw new Error(
            "Qdrant collection has an incompatible vector configuration"
        );
    }
}

async function upsert(points, options = {}) {
    if (!Array.isArray(points) || !points.length) {
        return;
    }

    const target = await resolveTarget(options);
    const qdrant = await getClient();

    await qdrant.upsert(target.collection, {
        wait: true,
        points
    });
}

async function search(vector, limit = 20) {
    if (!Array.isArray(vector)) {
        throw new TypeError("Search vector must be an array");
    }

    const settings = await Config.get();

    if (vector.length !== settings.embeddingDimensions) {
        throw new Error("Search vector dimension mismatch");
    }

    const qdrant = await getClient();

    if (!(await collectionExists(qdrant, settings.collection))) {
        return [];
    }

    const result = await qdrant.query(settings.collection, {
        query: vector,
        limit,
        with_payload: true,
        with_vector: false
    });

    return Array.isArray(result.points) ? result.points : [];
}

async function deletePoints(ids, options = {}) {
    if (!Array.isArray(ids) || !ids.length) {
        return;
    }

    const target = await resolveTarget(options);
    const qdrant = await getClient();

    if (!(await collectionExists(qdrant, target.collection))) {
        return;
    }

    await qdrant.delete(target.collection, {
        wait: true,
        points: ids
    });
}

async function overwritePayload(points, payload, options = {}) {
    if (!Array.isArray(points) || points.length === 0) {
        throw new TypeError("Qdrant point IDs must be a non-empty array");
    }

    if (
        !payload ||
        typeof payload !== "object" ||
        Array.isArray(payload)
    ) {
        throw new TypeError("Qdrant payload must be an object");
    }

    const target = await resolveTarget(options);
    const qdrant = await getClient();

    if (!(await collectionExists(qdrant, target.collection))) {
        return false;
    }

    await qdrant.overwritePayload(target.collection, {
        wait: true,
        points,
        payload
    });

    return true;
}

async function deleteByFilter(filter, options = {}) {
    if (
        !filter ||
        typeof filter !== "object" ||
        Array.isArray(filter)
    ) {
        throw new TypeError("Qdrant filter is required");
    }

    const target = await resolveTarget(options);
    const qdrant = await getClient();

    if (!(await collectionExists(qdrant, target.collection))) {
        return;
    }

    await qdrant.delete(target.collection, {
        wait: true,
        filter
    });
}

async function scrollPosts(offset, limit = 256, options = {}) {
    const target = await resolveTarget(options);
    const qdrant = await getClient();

    if (!(await collectionExists(qdrant, target.collection))) {
        return {
            points: [],
            next_page_offset: null
        };
    }

    const result = await qdrant.scroll(target.collection, {
        filter: {
            must: [
                {
                    key: "type",
                    match: { value: "post" }
                }
            ]
        },
        limit,
        offset,
        with_payload: true,
        with_vector: false
    });

    return {
        points: Array.isArray(result.points) ? result.points : [],
        next_page_offset: result.next_page_offset ?? null
    };
}

module.exports = {
    getClient,
    getCollectionInfo,
    countPosts,
    createCollection,
    deleteCollection,
    ensureCollection,
    upsert,
    search,
    deletePoints,
    overwritePayload,
    deleteByFilter,
    scrollPosts
};
