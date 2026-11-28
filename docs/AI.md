# AI, Embeddings and Qdrant

Version: 0.7.1

This document describes the AI architecture, semantic search, vector indexing
and Qdrant migration workflow in NodeBB Integration 0.7.1.

For MCP tools and authentication, see [MCP API Reference](MCP.md).

## 1. Architecture overview

The plugin separates two AI responsibilities:

- **LLM** — generates text and performs language-model tasks.
- **Embeddings** — converts text into numerical vectors used for semantic
  search and knowledge-base indexing.

These are independent integrations. They may use different providers,
models, API endpoints and credentials.

Qdrant stores the vectors produced by the Embeddings provider. It is the
vector database, not an LLM or an Embeddings provider.

The semantic-search pipeline is:

1. Forum content is collected for indexing.
2. The Embeddings provider converts text into vectors.
3. Vectors and associated payload data are written to Qdrant.
4. A search query is converted into a vector by the same Embeddings
   configuration.
5. The plugin searches the configured Qdrant collection and returns
   matching forum content.

The query-embedding model and the model used to index the collection must
be compatible. Changing the embedding model or its output dimensions may
require a collection migration and reindexing.

## 2. LLM configuration

The LLM integration is used for language-model operations. Its configuration
is independent of the Embeddings configuration.

Version 0.7.1 includes OpenAI-compatible provider integrations for:

- OpenAI
- Ollama
- LM Studio
- LocalAI
- vLLM

The exact connection requirements depend on the selected provider and its
deployment. In general, configure the provider, API endpoint when required,
credentials when required, and the model identifier accepted by that
provider.

For locally hosted services, make sure the NodeBB server or the plugin's
runtime environment can reach the configured endpoint. A URL reachable from
a desktop browser is not necessarily reachable from the NodeBB server.

Use the plugin administration interface to configure the LLM provider and
model. Use its available connection or model-listing checks where applicable.

Changing the LLM provider does not by itself change the embedding vectors
already stored in Qdrant.

## 3. Embeddings configuration

Embeddings are used to create vectors for forum content and search queries.

The Embeddings configuration is independent of the LLM configuration.
A working LLM connection does not imply that semantic search is configured:
the Embeddings provider must also be configured and reachable.

Configure the Embeddings provider, endpoint and credentials as required by
that provider, together with the embedding model.

The model must return valid numeric vectors. The plugin validates embedding
responses and checks vector dimensions before using them.

The default configured embedding dimension is 1,536. The default
`embeddingSendDimensions` value is enabled. The actual values can be changed
in the administration interface, subject to the compatibility of the model
and the active Qdrant collection.

The Embeddings connection test sends a test input to the configured model
and validates the returned vector, including its length and numeric values.
A successful LLM connection or model-listing check does not verify the
Embeddings endpoint.

### 3.1. Dimensions

The embedding dimension is the number of numeric elements in each vector.

For example, a vector containing 1,536 numeric values has a dimension of
1,536. The configured Qdrant collection must use a compatible vector size.

Some embedding APIs allow the requested output dimensions to be specified
in the request. The `embeddingSendDimensions` setting controls whether the
plugin sends the `dimensions` parameter to the Embeddings API. This option
is enabled by default.

When this option is disabled, the plugin omits the parameter from the API
request. It does not, however, accept an arbitrary vector size: the returned
vector must still have exactly the configured `embeddingDimensions` length.
This is important for providers or models that do not support a
request-level dimensions option. In that case, configure the expected
dimension to match the model's actual output.

Do not assume that two different embedding models produce compatible
vectors merely because their dimensions are equal. Semantic compatibility
depends on the model as well as the vector size.

## 4. Qdrant

Qdrant stores the vector index used by semantic search.

Configure the Qdrant connection and the collection through the plugin's
administration settings. The NodeBB server must be able to reach the Qdrant
endpoint.

The selected collection must have a vector configuration compatible with
the Embeddings output dimensions.

The plugin uses the configured collection for indexing and semantic search.
A collection with an incompatible vector size cannot be used with the
current Embeddings output.

### 4.1. Collection and vector compatibility

Before indexing, verify:

- Qdrant is reachable from the NodeBB server.
- The configured collection exists or is created by a supported plugin
  workflow.
- The collection's vector size matches the actual Embeddings output.
- The configured Embeddings model is the one intended for both indexing
  and query embedding.

The actual dimensions of an existing collection are important during
migration. The migration workflow can use the existing collection's
dimensions when they are available rather than relying only on a possibly
outdated configuration value.

## 5. Indexing and reindexing

Indexing converts forum content into vectors and stores them in Qdrant.

A full reindex rebuilds the vector index from forum content using the
currently configured Embeddings provider and model.

Before starting a full reindex:

1. Verify the Embeddings provider and model.
2. Verify that Qdrant is reachable.
3. Verify the target collection and vector dimensions.
4. Ensure that the NodeBB process has sufficient resources and that the
   indexing operation can complete.

Use the reindex controls and status information in the plugin
administration interface. Monitor the reported progress and final status.

A full reindex processes a snapshot of forum post IDs. After successful
indexing, it checks Qdrant for stale points and removes points belonging to
posts that no longer exist or have been deleted. Posts created after the
initial snapshot are not incorrectly removed if they still exist.

If one or more posts fail to index, the operation finishes with the
`completed_with_errors` status. In that case, stale-point cleanup is skipped.
Review the reported errors and resolve them before relying on the index as
fully rebuilt.

A full reindex and an Embeddings dimension migration cannot run at the same
time. The plugin rejects an attempt to start either operation while the
other is running.

A successful LLM connection test is not a substitute for testing the
Embeddings connection. Semantic search depends on Embeddings and Qdrant.

## 6. Changing the Embeddings model or dimensions

Changing the Embeddings model can change the meaning and/or size of vectors.
Existing vectors should not be mixed with vectors generated by an
incompatible model.

When a change requires a different vector size, use the plugin's migration
workflow rather than manually changing the active collection dimensions.

The normal settings update path does not directly change the configured
embedding dimension or switch the active collection. The migration workflow
is responsible for preparing and activating the replacement index.

The migration operation accepts a target dimension; it does not accept or
switch an Embeddings model identifier. Configure and test the intended model
separately before starting a migration. A migration to the dimension already
used by the active collection is rejected as unnecessary.

## 7. Qdrant collection migration

Version 0.7.1 includes a migration workflow for changing the vector
collection dimensions.

At a high level, the workflow is designed to avoid replacing the active
collection before the replacement index is ready.

The migration process includes the following stages:

1. Read the current configuration and inspect the source collection.
2. Determine the source vector dimensions, using the existing collection
   dimensions when available.
3. Prepare a separate temporary target collection with the required
   dimensions.
4. Re-embed and index the forum content into the target collection.
5. Track content changes that occur while indexing is in progress.
6. Replay the tracked changes so that the target index reflects updates
   and deletions made during the migration.
7. Apply a write barrier before the final switch so that outstanding
   changes are not silently lost.
8. Switch the active configuration only after the migration has succeeded.
9. Remove the old collection after the new collection has become active.

The temporary collection allows the existing index to remain available
while the replacement is being prepared.

### 7.1. Migration failure

If migration fails before the configuration switch, the old collection
remains active and the temporary target is normally deleted.

If an error occurs after the configuration switch, the plugin attempts to
restore the original settings. If that rollback also fails, the migration
finishes with the `failed_rollback` status. In this case, the target
collection is deliberately preserved because it may still be the active
collection. Check the current plugin configuration and migration status
before taking any cleanup action.

If cleanup of the old collection fails after a successful switch, the new
collection remains active and the migration finishes with
`completed_with_cleanup_warning`. The old collection may remain in Qdrant
and can require manual cleanup after verifying which collection is active.

The migration requires a supported single-vector Qdrant collection using
Cosine distance. Do not manually delete either collection while a migration
is running.

### 7.2. Before starting a migration

- Confirm that the Embeddings provider and model are correct.
- Confirm that the provider returns vectors of the expected dimensions.
- Confirm that Qdrant has enough storage for the old and temporary
  collections to coexist during migration.
- Avoid restarting NodeBB or interrupting Qdrant while migration is active.
- Keep a backup of important data and configuration according to your
  normal server backup policy.

Migration time depends on the amount of forum content, provider response
time, network latency and available server resources.

## 8. Semantic search and MCP

The `search_knowledge` MCP tool performs semantic search against the
indexed forum knowledge base.

It requires:

- A configured and working Embeddings provider.
- A reachable Qdrant service.
- A working Qdrant collection compatible with the Embeddings vectors.
- An indexed knowledge base containing searchable content.

The LLM provider is not a substitute for the Embeddings provider. The
semantic-search query is embedded through the Embeddings integration.

Search results are filtered using the requesting user's NodeBB permissions:
the user must be allowed to read both the post and its topic. Categories
configured in the plugin's excluded-category list are also omitted from
the results. Therefore, a post being present in Qdrant does not guarantee
that it will be visible in every user's search results.

See [MCP API Reference](MCP.md) for tool arguments, authentication and
response formats.

## 9. Troubleshooting

### Embeddings connection fails

Check the configured provider, endpoint, credentials and model identifier.
Verify that the NodeBB server can reach the provider endpoint.

### Invalid embedding response

Check provider logs and model compatibility. The provider must return
valid numeric vectors in the expected response format.

### Vector dimension mismatch

Compare the actual Embeddings output dimensions with the Qdrant collection
configuration. If the required dimensions differ from the active
collection, use the migration workflow.

### Qdrant is unreachable

Check the Qdrant service status, endpoint, network connectivity and any
authentication or access restrictions configured for the service.

### Semantic search returns no useful results

Verify that indexing completed successfully, that the expected collection
is active, and that the query and indexed content use the same compatible
Embeddings configuration.

### Migration does not complete

Use the migration status and server logs to identify the failed stage.
Do not manually switch the active collection or delete the source
collection while the migration state is unresolved.

## 10. Operational recommendations

- Keep LLM and Embeddings configuration conceptually separate.
- Use the same Embeddings model for indexing and search queries.
- Do not change collection dimensions manually to bypass migration.
- Do not delete the active collection as a troubleshooting shortcut.
- Verify the migration result before removing any leftover collections.
- Back up NodeBB configuration and important Qdrant data before
  significant infrastructure changes.

---

This document describes the 0.7.1 architecture and migration behavior.
For exact setting names and provider-specific requirements, use the
settings exposed by the installed plugin version.
