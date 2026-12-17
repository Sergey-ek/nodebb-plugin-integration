# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to Semantic Versioning.

## [0.7.2] - 2026-12-17

### Added
- Added an ACP workflow to bootstrap a Qdrant knowledge collection from scratch, with progress reporting and retries for failed posts.
- Added manual indexing of an individual forum post from ACP.
- Added an exact count of indexed post vectors to the Qdrant collection settings in ACP, refreshed periodically.
- Added shared operation locking for bootstrap, full reindexing and embedding-dimension migration.

### Changed
- Improved indexing consistency while bulk operations are running by coordinating post updates with the active operation.
- Improved bootstrap and migration diagnostics with stage timings, failure details and operation state.
- Extended Embeddings request timeout handling for long-running indexing jobs.
- Updated the OpenAI-compatible request transport.

### Testing
- Verified the complete test suite: 564 passing.

### Upgrade notes
- No Qdrant dimension migration or full reindex is required solely for upgrading from 0.7.1.
- Existing Qdrant collections and vectors remain in place. Use bootstrap when creating the index from scratch and manual single-post indexing when an individual post needs to be indexed again.

## [0.7.1] - 2026-11-28

### Added
- Added a shared OpenAI-compatible provider helper for LLM and Embeddings adapters.
- Added support for OpenAI-compatible services including OpenAI, Ollama, LM Studio, LocalAI and vLLM.
- Added provider model listing and Embeddings connectivity testing with response validation.
- Added validation of embedding vectors, including non-empty vectors, exact configured dimensions and finite numeric values.
- Added a dedicated Qdrant embedding-dimension migration workflow using a temporary target collection.
- Added migration synchronization for post updates and deletions occurring while the target collection is being indexed.
- Added ACP display of detected Qdrant collection dimensions and migration status.

### Changed
- Embeddings requests now send the `dimensions` parameter only when **Send Dimensions** is enabled.
- The actual vector dimensions reported by an existing Qdrant collection are used as the source of truth when preparing a dimension migration.
- The active collection configuration is changed only after the target collection has been indexed and synchronized successfully.
- The previous collection is removed only after the migration switch; a cleanup failure does not roll back the successfully activated target collection.
- Kept regular full reindexing separate from embedding-dimension migration.
- Restricted ordinary configuration updates from directly changing the active collection or embedding dimensions; the migration workflow commits these settings after successful completion.

### Testing
- Added tests for OpenAI-compatible provider handling and embedding response validation.
- Added tests for Qdrant embedding-dimension migration, including synchronization of changes during migration and failure handling.
- Verified the complete test suite: 526 passing.

### Upgrade notes
- No dimension migration is required when upgrading from 0.7.0 if the current Embeddings configuration and Qdrant collection are already compatible.
- Use the dedicated migration workflow when changing the embedding vector dimensions. A regular full reindex does not resize an existing Qdrant collection.
- Migration regenerates vectors using the currently configured Embeddings provider and model; it does not convert old vectors mathematically.
- If migration fails before the collection switch, the existing collection remains active. If old-collection cleanup fails after a successful switch, the new collection remains active and the old collection may require manual cleanup.

## [0.7.0] - 2026-11-28

### Added
- Added independent LLM and Embeddings provider configurations.
- Added OpenAI-compatible LLM integration with configurable Base URL, API key, model and timeout.
- Added chat completions, streaming responses, streamed tool-call aggregation and model listing.
- Added OpenAI-compatible Embeddings integration with independent endpoint, API key, model, dimensions and timeout.
- Added HTML-to-text normalization before embedding generation, including removal of non-content elements and preservation of preformatted text.
- Added a configurable maximum embedding input length of 30,000 characters.
- Added Qdrant collection creation and validation during indexing, checking configured vector dimensions and Cosine distance.
- Added post indexing and vector removal through NodeBB post and topic lifecycle events.
- Added per-post operation serialization within a single NodeBB process.
- Added an ACP action for full Qdrant reindexing with operation status and progress reporting.
- Added stale-vector cleanup after a successful full reindex; cleanup is skipped if any post fails to index.
- Added reindexing of topic posts after a topic is moved to another category.
- Added semantic search with current NodeBB post and topic permission checks and metadata validation.
- Added an independent AI API token and OpenAI-compatible API endpoints:
  - `GET /api/v3/integration/ai/v1/models`
  - `POST /api/v3/integration/ai/v1/chat/completions`
- Added Server-Sent Events (SSE) streaming support to the AI API.
- Added AI API token display, copy and regeneration controls to the ACP.
- Added separate LLM, Embeddings, AI API, Qdrant and indexing sections to the ACP configuration.

### Changed
- Replaced the previous single AI provider configuration with independent LLM and Embeddings configurations.
- Separated LLM and Embeddings provider credentials and API endpoints.
- Updated semantic search and indexing to use the new Embeddings configuration.
- Updated Qdrant integration to validate collection vector dimensions and distance configuration.
- Updated the administration interface for the new AI architecture.

### Security
- Added independent authentication for the AI API.
- Kept the AI API token separate from MCP OAuth tokens, the legacy MCP Bearer token, the internal API token and provider API keys.
- Kept LLM and Embeddings provider API keys out of public configuration responses.
- Preserved NodeBB permission checks when retrieving semantic search results.

### Upgrade notes
- LLM and Embeddings settings must be configured again after upgrading to 0.7.0. Previous AI settings are not automatically migrated.
- A complete Qdrant reindex is required to regenerate vectors using the newly configured Embeddings model.
- The configured Qdrant collection must use the same vector dimensions as the Embeddings configuration and Cosine distance.
- Indexing operations and full reindex state are process-local. Cross-process coordination is not provided.

## [0.6.3] - 2026-11-19

### Added
- Added OAuth 2.0 Protected Resource Metadata support according to RFC 9728.
- Added the `/.well-known/oauth-protected-resource/mcp` endpoint.
- Added resource metadata discovery information to OAuth MCP authentication challenges.

### Fixed
- Fixed OAuth MCP authentication challenges to include the `resource_metadata` parameter for protected resource discovery.
- Added validation of the protected resource metadata URL passed to the MCP server.
- Ensured the MCP child process is restarted when the public NodeBB URL changes.

### Testing
- Added tests for Protected Resource Metadata discovery and OAuth authentication challenges.
- Added tests for metadata URL validation and MCP manager configuration.
- Verified backward compatibility with Legacy Bearer authentication.

## [0.6.2] - 2026-11-17

### Added
- Added an OAuth 2.0 authorization server with Authorization Code flow and PKCE.
- Added Client ID Metadata Documents (CIMD) support for OAuth clients.
- Added an explicit user consent flow and automatic client registration after approval.
- Added MCP access management to the user profile, including global access control and per-client revocation.
- Added refresh token rotation and replay detection.
- Added OAuth storage adapters for Redis, MongoDB and PostgreSQL.

### Testing
- Redis storage adapter verified.
- MongoDB and PostgreSQL adapters implemented; live integration testing has not yet been performed.

### Security
- Added permission and grant validation for OAuth-authenticated MCP requests.
- Added immediate invalidation of existing access when global MCP access is disabled.

## [0.6.1] - 2026-11-12

### Fixed
- Fixed MCP API requests with empty request bodies and GET/HEAD methods.
- Fixed forum URL retrieval in `get_forum_info` using NodeBB configuration.
- Fixed default language retrieval in `get_forum_info`.
- Fixed category ID retrieval in `get_post` by using the associated topic data.
- Improved handling of missing or deleted topics when retrieving posts.

## [0.6.0] - 2026-11-11

### Added
- Expanded the MCP server to provide 15 tools for interacting with NodeBB.
- Added topic and post creation and editing operations.
- Added soft-delete and restore operations for topics and posts.
- Added bulk deletion of a user's posts.
- Added paginated topic and post listing.
- Added API route tests and expanded MCP tool tests.

### Changed
- Improved NodeBB permission checks for operations performed through the integration.
- Improved request validation, authorization and error handling in API routes.
- Improved handling of NodeBB topics, posts and users.
- Updated MCP server version information to `0.6.0`.
- Updated documentation for NodeBB 4.x and Node.js >= 22.

### Fixed
- Improved handling of individual failures during bulk post deletion.
- Clarified pagination metadata so `hasMore` is treated as an estimate based on NodeBB's total count, not a guarantee that the next page contains results.
