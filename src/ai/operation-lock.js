"use strict";

let owner = null;

function acquire(name) {
    if (typeof name !== "string" || !name.trim()) {
        throw new TypeError("Operation name is required");
    }

    if (owner !== null) {
        throw new Error(
            `Cannot start ${name}: ${owner} operation is already running`
        );
    }

    owner = name;

    let released = false;

    return function release() {
        if (released) {
            return false;
        }

        released = true;

        if (owner === name) {
            owner = null;
            return true;
        }

        return false;
    };
}

function getOwner() {
    return owner;
}

module.exports = {
    acquire,
    getOwner
};
