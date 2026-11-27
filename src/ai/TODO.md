# AI indexer — TODO

## Multi-worker coordination — deferred

- Current implementation serializes post operations only within one
  Node.js process using the local `postOperations` Map.
- Keep the current single-process behavior for now.
- Before running multiple NodeBB workers against the same Qdrant
  collection, implement cross-process coordination for index/delete
  operations on the same post.
- Reuse the existing NodeBB database detection and connection
  infrastructure from OAuth storage adapters.
- Do not duplicate database detection or introduce a Redis-only
  dependency.
- Define a separate coordination contract; do not extend the
  OAuth-specific storage contract.
- Implement adapters for Redis, MongoDB, and PostgreSQL as appropriate.
- Review lock ownership, lease renewal, process crashes, lease expiry,
  and stale workers.
- Account for the fact that Qdrant does not enforce fencing tokens;
  do not claim stronger race protection than the implementation provides.
- Add tests for concurrent workers, lock expiry, failed renewal,
  process interruption, and index/delete ordering.


## Full reindex interruption and restart — pending

- Run a full reindex against an isolated NodeBB and Qdrant test collection.
- Terminate the NodeBB process during indexing, before cleanup begins.
- Restart NodeBB and verify that the in-memory reindex state is reset.
- Start a new full reindex and verify that deterministic point IDs prevent
  duplicate vectors.
- Compare final Qdrant point IDs and payloads with current eligible NodeBB posts.
- Verify stale-point cleanup after a successful complete run.
- Verify cleanup is skipped after indexing failures.
- Document that interrupted runs currently require a new full reindex;
  there is no persisted checkpoint or automatic resume.
