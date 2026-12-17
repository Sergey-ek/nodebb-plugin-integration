"use strict";

const assert = require("node:assert/strict");
const { describe, it, beforeEach } = require("mocha");

const OperationLock = require("../src/ai/operation-lock");

describe("AI operation lock", () => {
    beforeEach(() => {
        const owner = OperationLock.getOwner();

        if (owner !== null) {
            throw new Error(`Lock leaked from previous test: ${owner}`);
        }
    });

    it("prevents reindex while migration is running", () => {
        const release = OperationLock.acquire("migration");

        assert.equal(OperationLock.getOwner(), "migration");
        assert.throws(
            () => OperationLock.acquire("reindex"),
            /migration operation is already running/
        );

        assert.equal(release(), true);
        assert.equal(OperationLock.getOwner(), null);
    });

    it("prevents bootstrap while reindex is running", () => {
        const release = OperationLock.acquire("reindex");

        assert.throws(
            () => OperationLock.acquire("bootstrap"),
            /reindex operation is already running/
        );

        assert.equal(release(), true);
        assert.equal(OperationLock.getOwner(), null);
    });

    it("prevents migration while bootstrap is running", () => {
        const release = OperationLock.acquire("bootstrap");

        assert.throws(
            () => OperationLock.acquire("migration"),
            /bootstrap operation is already running/
        );

        assert.equal(release(), true);
        assert.equal(OperationLock.getOwner(), null);
    });

    it("allows a new operation after release", () => {
        const releaseMigration = OperationLock.acquire("migration");

        assert.equal(releaseMigration(), true);
        assert.equal(OperationLock.getOwner(), null);

        const releaseBootstrap = OperationLock.acquire("bootstrap");

        assert.equal(OperationLock.getOwner(), "bootstrap");
        assert.equal(releaseBootstrap(), true);
        assert.equal(OperationLock.getOwner(), null);
    });

    it("makes release idempotent", () => {
        const release = OperationLock.acquire("reindex");

        assert.equal(release(), true);
        assert.equal(release(), false);
        assert.equal(OperationLock.getOwner(), null);
    });

    it("rejects invalid operation names", () => {
        assert.throws(() => OperationLock.acquire(""), TypeError);
        assert.throws(() => OperationLock.acquire("   "), TypeError);
        assert.throws(() => OperationLock.acquire(null), TypeError);
        assert.equal(OperationLock.getOwner(), null);
    });
});
