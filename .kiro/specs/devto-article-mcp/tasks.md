# Implementation Plan: Dev.to Article MCP Server

## Overview

This plan implements a custom MCP server in TypeScript that validates local Dev.to Markdown articles, applies safe fixes, and connects Kiro to the live Dev.to service by creating unpublished drafts through the Forem API. The Submission MVP includes both the offline toolchain and the live external-system connection. Tasks are grouped by component; the dependency graph at the end is authoritative for execution order.

## Tasks

- [ ] 1. Project scaffolding and core interfaces
  - [ ] 1.1 Initialize project structure with package.json, tsconfig, and vitest config
    - Create `package.json` with `name: "devto-article-mcp"`, `type: "module"`, engines `>=24`
    - Install the latest supported stable 1.x official SDK (`@modelcontextprotocol/sdk@^1.29.0` at design time), Zod 4, `yaml`, `unified`, and `remark-parse`
    - Add devDependencies: `vitest`, `@vitest/coverage-v8`, `fast-check`, `msw`, `typescript`, `tsx`, `@types/node`
    - Create `tsconfig.json` targeting ES2024, module NodeNext, strict mode
    - Create `vitest.config.ts` with v8 coverage, 90% threshold, JUnit reporter, and a recorded fast-check seed
    - Add npm scripts: `test`, `test:coverage`, `test:property`, `typecheck`, `build`, `start`, `smoke:live-draft`
    - Generate and commit `package-lock.json`; CI uses `npm ci`
    - Note engines `>=24` satisfies Req 1.2 ("Node.js 20 or newer") by selecting the current LTS baseline from the design
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 16.1, 16.5, 16.6, 16.7_

  - [ ] 1.2 Define core TypeScript interfaces and type definitions
    - Create `src/types.ts` with interfaces: `ServerConfig`, `Diagnostic`, `FileResult`, `ValidationResult`, `OperationalError`, `ToolEnvelope`, `ArticleSource`, `ParsedArticle`, `ParseResult`, `FixChange`, `FixPreviewResult`, `FixApplyResult`, `ChangedFile`, `DraftCreateRequest`, `DraftCreateResponse`, `RetryConfig`
    - Define `Severity`, `OverallStatus`, `RuleContext`, `Rule` types
    - Ensure `Diagnostic` includes optional `fixHint` and `autoFixable`
    - Define all operational error code constants
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.7_

  - [ ] 1.3 Create directory structure for source and test files
    - Create `src/` directory with subdirectories: `rules/`, `tools/`
    - Create `tests/` directory with subdirectories: `unit/`, `unit/rules/`, `property/`, `integration/`, `fixtures/`
    - Keep fixture files under `tests/fixtures/` as required by the fixture contract
    - _Requirements: 14.3_

- [ ] 2. Configuration manager
  - [ ] 2.1 Implement configuration loading from environment variables
    - Create `src/config.ts` implementing `loadConfig(env, cwd)`
    - Resolve `workspaceRoot` with `realpath`; require `articlesRoot` to be relative
    - Precedence: host-configured `WORKSPACE_ROOT` / `DEVTO_WORKSPACE_ROOT` → supplied `cwd`
    - Parse `ARTICLES_ROOT` (default `articles`), `DEVTO_API_KEY`, `DEVTO_API_BASE_URL` (default `https://dev.to/api`), `LOG_LEVEL` (default `info`), `MAX_FILE_SIZE_BYTES` (default `1048576`)
    - Validate: reject invalid enum values, malformed URLs, absolute `ARTICLES_ROOT`, non-positive file-size, non-http(s) base URL in production
    - Fail startup with `CONFIG_INVALID` on invalid configuration
    - _Requirements: 2.3, 2.4, 2.5, 2.6_

  - [ ] 2.2 Write unit tests for configuration manager
    - Test default values applied correctly
    - Test invalid enum rejection, malformed URL rejection, absolute ARTICLES_ROOT rejection
    - Test workspace root resolution precedence
    - _Requirements: 2.3, 2.4, 2.5, 2.6_

- [ ] 3. Path resolver and safety module
  - [ ] 3.1 Implement path resolver with safety checks
    - Create `src/path-resolver.ts` with `resolveSafeExistingPath`, `resolveSafeParent`, `isWithinRoot`
    - Use `path.relative` for containment check (segment-based, not string-prefix)
    - Resolve both workspace root and candidate with `realpath` before comparison
    - Reject absolute paths outside root, `..` traversal, symbolic-link escape
    - Reject empty paths and NUL-containing paths
    - Do not follow symlink directories during scans
    - Re-check containment immediately before writes
    - _Requirements: 3.6, 4.7_

  - [ ] 3.2 Write property test for path safety rejection
    - **Property 4: Path Safety Rejection**
    - **Validates: Requirements 3.6, 4.7**

  - [ ] 3.3 Write unit tests for path resolver
    - Test absolute path outside root rejection
    - Test `..` traversal rejection
    - Test symlink escape rejection
    - Test valid relative paths resolve correctly
    - Enforce 100% branch coverage for `src/path-resolver.ts`
    - _Requirements: 15.6_

- [ ] 4. Bounded UTF-8 file reader
  - [ ] 4.1 Implement file reader with size and encoding validation
    - Create `src/file-reader.ts` implementing `readArticle`
    - Open already-resolved regular file, reject non-files with `NOT_A_FILE`
    - Check size before allocation and after reading against `maxFileSizeBytes`
    - Decode with `TextDecoder("utf-8", { fatal: true })`
    - Map errors to `FILE_NOT_FOUND`, `FILE_UNREADABLE`, `FILE_TOO_LARGE`, `INVALID_ENCODING`
    - Return `ArticleSource` with absolutePath, relativePath (normalized `/` separators), content, bytes, mode
    - _Requirements: 3.2, 3.7_

  - [ ] 4.2 Write unit tests for file reader
    - Test non-existent file returns FILE_NOT_FOUND
    - Test unreadable file returns FILE_UNREADABLE
    - Test oversized file returns FILE_TOO_LARGE
    - Test invalid UTF-8 returns INVALID_ENCODING
    - Test valid file returns correct ArticleSource
    - _Requirements: 15.7_

- [ ] 5. Frontmatter and Markdown parsers
  - [ ] 5.1 Implement frontmatter parser
    - Create `src/frontmatter-parser.ts` implementing `parseArticle`
    - Detect opening `---` at line 1, find matching closing `---`
    - Handle optional UTF-8 BOM removal before delimiter detection
    - Use `yaml` library with YAML 1.2 defaults, reject duplicate keys, no custom tags
    - Bound YAML alias expansion
    - Retain source tokens for fixer preservation
    - Return `ParseResult` with appropriate kind: `parsed`, `missing_frontmatter`, `invalid_frontmatter`
    - Validate root is a YAML mapping; reject scalars, sequences, duplicates
    - Parse Markdown body separately even on frontmatter failure
    - _Requirements: 6.1, 6.2, 6.9, 6.10, 6.11_

  - [ ] 5.2 Implement Markdown AST parser
    - Create `src/markdown-parser.ts` using `unified` + `remark-parse`
    - Parse body into AST with source positions
    - Translate positions to original file lines using `bodyStartLine`
    - Ensure headings/images inside fenced code blocks are not misclassified
    - Provide a stable AST interface used by body/image/heading rules
    - _Requirements: 8.2, 8.3, 8.4_

  - [ ] 5.3 Write property test for frontmatter boundary integrity
    - **Property 6: Frontmatter Boundary Integrity**
    - **Validates: Requirement 6.10**

  - [ ] 5.4 Write unit tests for frontmatter parser
    - Test valid frontmatter parsing
    - Test missing frontmatter detection
    - Test invalid YAML with error location
    - Test missing closing delimiter
    - Test body content resembling frontmatter not misinterpreted
    - Test non-mapping root (scalar, sequence) produces invalid_frontmatter
    - _Requirements: 15.5_

  - [ ] 5.5 Write unit tests for Markdown parser
    - Test heading detection at correct line numbers
    - Test image detection with positions
    - Test code blocks are not misclassified
    - _Requirements: 15.1_

- [ ] 6. Checkpoint - Core parsing infrastructure
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 7. Rule engine and individual validation rules
  - [ ] 7.1 Implement rule engine framework and diagnostic collector
    - Create `src/rule-engine.ts` with `RULE_CATALOG` registry, rule execution, and `sortDiagnostics`
    - Implement deterministic sort: file path → line → column (nulls last) → rule ID
    - Implement `computeStatus`: fail if any error or operational error, warning if any warning, else pass
    - Skip metadata-dependent rules when frontmatter is missing/invalid; still run body rules
    - Ensure rule helpers can attach `fixHint` and `autoFixable` where applicable
    - _Requirements: 3.4, 13.4, 13.5_

  - [ ] 7.2 Implement frontmatter rules
    - Create `src/rules/frontmatter.ts` with: `frontmatter.missing`, `frontmatter.invalid_yaml`, `frontmatter.unknown_key`
    - `frontmatter.missing` → error when no `---` block
    - `frontmatter.invalid_yaml` → error with parse error detail and line/column when available
    - `frontmatter.unknown_key` → warning for keys not in recognized set
    - Recognized set: title, published, tags, canonical_url, cover_image, series, description, date, id, devto_id
    - _Requirements: 6.1, 6.2, 6.8, 6.11, 6.12_

  - [ ] 7.3 Implement title rules
    - Create `src/rules/title.ts` with: `title.missing`, `title.invalid_type`, `title.too_long`
    - `title.missing` → error when absent or empty
    - `title.invalid_type` → error when present but not a string
    - `title.too_long` → error when > 128 characters
    - _Requirements: 6.3, 6.4_

  - [ ] 7.4 Implement tag rules
    - Create `src/rules/tags.ts` with: `tags.missing`, `tags.too_many`, `tags.alphanumeric`, `tags.empty`, `tags.duplicate`, `tags.too_long`, `tags.invalid_type`
    - Support YAML sequences, flow arrays, quoted scalars, comma-separated scalars
    - Scalar strings split on commas without dropping empty entries; each trimmed
    - Evaluation order: blank → `tags.empty` only; else length → `tags.too_long`; else charset → `tags.alphanumeric`; then list-level `tags.too_many` / `tags.duplicate`
    - Case-insensitive duplicate detection; preserve original casing in diagnostics
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8_

  - [ ] 7.5 Implement body and asset rules
    - Create `src/rules/body.ts` with: `body.empty`, `body.too_short`, `heading.h1_in_body`, `image.not_absolute`, `image.missing_alt`
    - `body.empty` → error when body is whitespace only
    - `body.too_short` → warning when body has fewer than 50 non-whitespace characters
    - `heading.h1_in_body` → warning with line number for depth-1 headings
    - `image.not_absolute` → error for images without absolute http/https URL
    - `image.missing_alt` → warning when alt text absent or empty after trim
    - Visit image nodes and image-reference nodes; skip HTML `<img>`
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5_

  - [ ] 7.6 Implement field type and publication metadata rules
    - Create `src/rules/fields.ts` with: `published.invalid_type`, `canonical_url.invalid`, `cover_image.not_absolute`, `series.invalid_type`, `description.invalid_type`, `date.invalid_type`, `id.invalid_type`, `devto_id.invalid_type`
    - `canonical_url.invalid` → error when not absolute http/https URL or contains spaces
    - `cover_image.not_absolute` → error when not absolute http/https URL
    - _Requirements: 6.5, 6.6, 6.7, 6.13, 6.14_

  - [ ] 7.7 Write property tests for title and tag boundaries
    - **Property 7: Title Validation Boundary**
    - **Validates: Requirements 6.3, 6.4**
    - **Property 8: Tag Count and Length Boundary**
    - **Validates: Requirements 7.2, 7.6**

  - [ ] 7.8 Write property test for tag format validation
    - **Property 9: Tag Format Validation**
    - **Validates: Requirements 7.3, 7.4, 7.5, 7.7, 7.8**

  - [ ] 7.9 Write property test for URL absoluteness validation
    - **Property 10: URL Absoluteness Validation**
    - **Validates: Requirements 6.6, 6.7, 8.2**

  - [ ] 7.10 Write property test for recognized key acceptance
    - **Property 11: Recognized Key Acceptance**
    - **Validates: Requirements 6.8, 6.12**

  - [ ] 7.11 Write unit tests for all MVP validation rules
    - One positive case (rule does not fire) and one negative case per rule
    - Test all tag format variants: YAML block sequence, flow array, single-quoted, double-quoted, comma-separated
    - Test boundary conditions: 128 chars title, 4 tags, 30-char tags
    - Test tag evaluation order exclusivity
    - _Requirements: 15.1, 15.2, 15.3, 15.4_

- [ ] 8. Validation pipeline and tool handlers
  - [ ] 8.1 Implement validation pipeline
    - Create `src/pipeline.ts` implementing `validateOne` and batch validation
    - Orchestrate: safe path resolution → bounded read → parse → rule evaluation → deterministic sort → count/status
    - Implement `discoverMarkdownFiles`: recursive `*.md` scan, lexically sorted, no symlink directory following
    - Empty discovery returns successful empty `ValidationResult` (filesScanned: 0)
    - Batch isolation: individual file errors captured per-file without aborting remaining validations
    - _Requirements: 3.1, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 13.6_

  - [ ] 8.2 Implement validate_article tool handler
    - Create `src/tools/validate-article.ts`
    - Accept `file` parameter (workspace-relative path)
    - Call `validateOne`, wrap in `ToolEnvelope`
    - Return structured content with JSON text content and structuredContent
    - _Requirements: 3.1, 3.3, 12.5_

  - [ ] 8.3 Implement validate_articles tool handler
    - Create `src/tools/validate-articles.ts`
    - Accept optional `directory` parameter, default to configured articlesRoot
    - Discover Markdown files recursively, validate each independently
    - Return aggregated `ValidationResult`
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5_

  - [ ] 8.4 Implement validate_changed_articles tool handler
    - Create `src/tools/validate-changed-articles.ts`
    - Accept optional `base` parameter
    - Delegate to git integration for changed-file detection
    - Validate only changed files, return combined results
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6_

  - [ ] 8.5 Write property tests for validation result and ordering
    - **Property 1: Validation Result Schema Completeness**
    - **Validates: Requirements 3.3, 13.1, 13.2, 12.8**
    - **Property 2: Deterministic Diagnostic Ordering**
    - **Validates: Requirements 3.4, 13.5**
    - **Property 2b: Batch File Discovery Order**
    - **Validates: Requirements 4.1, 4.6**

  - [ ] 8.6 Write property test for batch isolation
    - **Property 5: Batch Isolation**
    - **Validates: Requirements 4.3, 13.6**

  - [ ] 8.7 Write property test for read-only file invariant
    - **Property 3: Read-Only File Invariant**
    - **Validates: Requirements 3.5, 10.1, 11.8**

  - [ ] 8.8 Write unit tests for validation pipeline
    - Test batch validation over nested directories
    - Test empty directories return empty result
    - Test mixed valid/invalid articles (one failing does not abort batch)
    - Test result contract shape: status computation, counts, ordering
    - _Requirements: 15.8, 15.12_

- [ ] 9. Checkpoint - Core validation engine complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 10. Git integration for changed-file detection
  - [ ] 10.1 Implement Git changed-file detector
    - Create `src/git-adapter.ts` implementing `getChangedArticles`
    - Without base: parse `git status --porcelain=v1 -z --untracked-files=all -- <articlesRoot>`
    - With base: verify `${base}^{commit}` via `git rev-parse --verify --end-of-options`, use returned object ID in `git diff --name-status -z --diff-filter=AMR <objectId> -- <articlesRoot>`
    - Combine diff with untracked files from status
    - Handle NUL-delimited output, rename records (extra path fields)
    - Renames whose destination is Markdown are treated as changed
    - Exclude deleted files, non-Markdown, out-of-root paths
    - Deduplicate, restrict to `.md` (case-sensitive), lexically sort
    - Invoke git without shell (`child_process.execFile` or `spawn`)
    - Return `GIT_UNAVAILABLE` or `GIT_INVALID_REF` operational errors as appropriate
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5_

  - [ ] 10.2 Write property test for changed-file set correctness
    - **Property 20: Changed-File Set Correctness**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.4**

  - [ ] 10.3 Write unit tests for Git adapter
    - Test staged, unstaged, untracked file detection
    - Test deleted files excluded
    - Test nested and out-of-root changes
    - Test not-a-git-repository error
    - Test invalid base reference error
    - Test rename handling
    - _Requirements: 15.9_

- [ ] 11. Fixer engine
  - [ ] 11.1 Implement fix planner and preview generator
    - Create `src/fixer.ts` implementing `planFixes` and preview generation
    - Safe fixes: targeted whitespace/tag normalization that preserves untargeted values, order, and comments
    - Unsafe fixes: removing excess tags, renaming tags, changing URLs, altering published state
    - Compute SHA-256 content hash for staleness detection
    - Compute SHA-256 preview hash of canonical proposed change set
    - Return `FixPreviewResult` with changes, hasUnsafeChanges, contentHash, previewHash
    - Mutate parsed YAML document with source tokens retained; body unchanged
    - _Requirements: 10.1, 10.2, 10.3_

  - [ ] 11.2 Implement atomic file writer and apply logic
    - Implement `applyFixes` in `src/fixer.ts`
    - Reread and reparse file; recompute plan; compare both hashes
    - Reject stale preview (content hash mismatch) with `STALE_PREVIEW`
    - Reject plan mismatch (preview hash changed) with `PREVIEW_MISMATCH`
    - If recomputed change set is empty, return success without writing
    - Write to unpredictable same-directory temp file with exclusive creation
    - `fsync` content, preserve original permission mode, close
    - Re-check target containment/staleness, rename over target
    - Best-effort `fsync` parent directory
    - On any failure: close and remove temp file
    - Revalidate after apply and return new diagnostics
    - _Requirements: 10.4, 10.5, 10.6, 10.7, 10.8_

  - [ ] 11.3 Implement fix_article tool handler
    - Create `src/tools/fix-article.ts`
    - Accept: `file`, `mode` (preview/apply), `contentHash`, `previewHash`, `decisions`
    - In preview mode: resolve path, read, parse, plan fixes, return preview
    - In apply mode: validate required hashes present, call applyFixes with decisions
    - Return structured `FixPreviewResult` or `FixApplyResult`
    - _Requirements: 10.1, 10.6, 12.6_

  - [ ] 11.4 Write property tests for fixer
    - **Property 12: Fixer Preservation Invariant**
    - **Validates: Requirement 10.4**
    - **Property 13: Fixer Staleness Rejection**
    - **Validates: Requirement 10.6**
    - **Property 19: Atomic Fix Failure**
    - **Validates: Requirement 10.5**

  - [ ] 11.5 Write unit tests for fixer
    - Test preview-without-write
    - Test safe fixes are written only after explicit apply mode
    - Test ambiguous fixes require confirmation
    - Test stale-preview rejection
    - Test empty change set returns success without write
    - Test atomic replacement (temp file cleanup on failure)
    - Test body and unrelated fields preserved
    - Test post-fix revalidation
    - _Requirements: 15.10_

- [ ] 12. Forem API client with retry/backoff
  - [ ] 12.1 Implement draft request builder
    - Create `src/draft-builder.ts` implementing `buildDraftRequest`
    - Strip frontmatter from body_markdown (send body only)
    - Map title, tags (comma-joined), series, cover_image → main_image, canonical_url, description
    - Never include local-only fields: id, devto_id, date
    - Always set `published: false`
    - Add dedicated unit coverage for the request builder in the same task or adjacent client tests
    - _Requirements: 11.1, 11.2, 11.6_

  - [ ] 12.2 Implement Forem API client with retry
    - Create `src/forem-client.ts` implementing `createDraft`
    - Use native `fetch` with `AbortController` timeout per attempt
    - Set `redirect: "manual"` to prevent API key forwarding on redirect
    - Set bounded response body consumption
    - Validate 201 response with Zod; extract id, title, url, path
    - Headers: `api-key`, `Content-Type: application/json`, `Accept: application/json`
    - Exponential backoff: initial 1000ms, factor 2, max 30000ms, max 3 retries
    - Respect `Retry-After` header (delta-seconds and HTTP-date), capped at max delay
    - Retry on: timeout, connection errors, HTTP 429, 5xx
    - Never retry: any non-rate-limited 4xx response (all 4xx except 429)
    - Map HTTP failures to `API_ERROR` with `details.httpStatus` and `details.apiMessage` when available
    - Never expose API key in responses or logs
    - Dependency-inject sleep and fetch for testability
    - Enforce HTTPS for non-loopback hosts
    - Default live endpoint resolves to `https://dev.to/api/articles`
    - Reject redirects and never synthesize success IDs or URLs
    - _Requirements: 11.3, 11.4, 11.9, 11.10, 11.11, 11.12_

  - [ ] 12.3 Write property tests for draft creation
    - **Property 14: Draft Always Sets Published False**
    - **Validates: Requirement 11.2**
    - **Property 15: API Key Never Appears in Output**
    - **Validates: Requirement 11.3**
    - **Property 17: No Automatic Retry on Non-Rate-Limited 4xx**
    - **Validates: Requirement 11.10**
    - **Property 18: Draft Body Cannot Override Publication State**
    - **Validates: Requirements 11.2, 11.6**

  - [ ] 12.4 Write unit tests for Forem API client
    - Test successful draft creation returns correct fields
    - Test `published: false` enforcement regardless of frontmatter value
    - Test retry on 429 with Retry-After
    - Test retry on 5xx with backoff
    - Test no retry across representative non-429 4xx responses
    - Test timeout handling and retry exhaustion
    - Test API key never appears in error messages
    - Test invalid API response schema returns API_RESPONSE_INVALID
    - Test `API_ERROR` includes HTTP status and API message details
    - Test redirect refusal and oversized/invalid response handling
    - _Requirements: 11.4, 15.14_

- [ ] 13. create_devto_draft tool handler
  - [ ] 13.1 Implement create_devto_draft tool handler
    - Create `src/tools/create-devto-draft.ts`
    - Accept `file` parameter
    - Sequence: resolve → read → validate (full pipeline) → check for blocking errors → build draft request → call Forem API → return draft details
    - Return `VALIDATION_BLOCKED` if any error-severity diagnostics exist
    - Return `API_KEY_MISSING` if DEVTO_API_KEY not configured
    - Never modify local file after draft creation
    - Return id, title, url, path from validated Forem response
    - Ensure all returned identity/URL fields originate from the live validated Forem response
    - _Requirements: 11.1, 11.2, 11.5, 11.7, 11.8, 11.11, 11.12, 11.13_

  - [ ] 13.2 Write create_devto_draft handler tests
    - **Property 16: Pre-flight Validation Blocks Draft on Errors**
    - Verify blocking Diagnostics prevent the API client from being called
    - Verify missing API key returns `API_KEY_MISSING`
    - Verify successful output uses only validated fields returned by the API client
    - Verify local article bytes remain unchanged after success and failure
    - _Requirements: 11.3, 11.5, 11.7, 11.8, 11.11, 11.12, 15.14_

- [ ] 14. MCP server entry point with tool registration
  - [ ] 14.1 Implement structured logging to stderr
    - Create `src/logger.ts` with JSON structured logging
    - Format: `{"ts":"...","level":"...","component":"...","msg":"..."}`
    - Route all log output to stderr exclusively
    - Configurable via LOG_LEVEL; never log API keys (use [REDACTED])
    - _Requirements: 11.3, 12.4_

  - [ ] 14.2 Implement MCP server entry point
    - Create `src/index.ts` as main server entry point
    - Instantiate `McpServer` with name "devto-article-mcp", version from package.json
    - Load config at startup
    - Register all 5 tools with Zod input/output schemas and annotations
    - Define output schemas: `VALIDATION_RESULT_SHAPE`, `FIX_RESULT_SHAPE`, `DRAFT_RESULT_SHAPE`
    - Implement `toToolResult` returning content array + structuredContent
    - Connect `StdioServerTransport`
    - Ensure stdout is exclusively for MCP protocol; stderr for logging
    - Tool handlers catch all exceptions, never crash server
    - Register all tools even when DEVTO_API_KEY is absent
    - _Requirements: 1.3, 1.5, 2.1, 2.2, 2.7, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 17.1_

- [ ] 15. Checkpoint - Full server implementation complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 16. Test fixtures and expected results
  - [ ] 16.1 Create test fixture files
    - Create `tests/fixtures/valid-article.md` — triggers no diagnostics
    - Create `tests/fixtures/missing-frontmatter.md` — no `---` block
    - Create `tests/fixtures/invalid-yaml.md` — YAML parse failure
    - Create `tests/fixtures/non-mapping-frontmatter.md` — scalar/sequence root
    - Create `tests/fixtures/missing-title.md` — no title field
    - Create `tests/fixtures/title-too-long.md` — title over 128 characters
    - Create `tests/fixtures/missing-tags.md` — no tags field
    - Create `tests/fixtures/invalid-tag-chars.md` — non-alphanumeric tags
    - Create `tests/fixtures/too-many-tags.md` — 5+ tags
    - Create `tests/fixtures/empty-tags.md` — blank tag entries
    - Create `tests/fixtures/duplicate-tags.md` — case-insensitive duplicates
    - Create `tests/fixtures/yaml-sequence-tags.md` — YAML block sequence
    - Create `tests/fixtures/yaml-flow-tags.md` — YAML flow array
    - Create `tests/fixtures/single-quoted-tags.md` — single-quoted scalar
    - Create `tests/fixtures/double-quoted-tags.md` — double-quoted scalar
    - Create `tests/fixtures/comma-separated-tags.md` — comma-separated scalar
    - Create `tests/fixtures/tag-boundary-30.md` — exactly 30-char tag (pass)
    - Create `tests/fixtures/tag-boundary-31.md` — 31-char tag (fail)
    - Create `tests/fixtures/four-tags.md` — exactly 4 tags (pass)
    - Create `tests/fixtures/five-tags.md` — 5 tags (fail)
    - Create `tests/fixtures/missing-closing-delimiter.md`
    - Create `tests/fixtures/delimiter-not-at-start.md`
    - Create `tests/fixtures/body-frontmatter-lookalike.md`
    - Create `tests/fixtures/relative-cover-image.md`
    - Create `tests/fixtures/relative-inline-images.md`
    - Create `tests/fixtures/missing-image-alt.md`
    - Create `tests/fixtures/h1-in-body.md`
    - Create `tests/fixtures/invalid-canonical-url.md`
    - Create `tests/fixtures/canonical-url-whitespace.md`
    - Create `tests/fixtures/unknown-frontmatter-key.md`
    - Create `tests/fixtures/nested/deep-article.md`
    - Create `tests/fixtures/empty-body.md`
    - Create `tests/fixtures/body-too-short.md`
    - Create `tests/fixtures/title-boundary-128.md` — exactly 128-char title (pass)
    - Create `tests/fixtures/title-boundary-129.md` — 129-char title (fail)
    - Create `tests/fixtures/invalid-field-types.md` — includes `published.invalid_type` and other typed fields
    - Create `tests/fixtures/multiple-issues.md` — triggers multiple distinct rules
    - _Requirements: 14.1, 14.3, 14.4, 14.5_

  - [ ] 16.2 Create expected-results.json baseline
    - Create `tests/fixtures/expected-results.json` with per-fixture expected rules, severities, and line/column where available
    - Each fixture maps to an array of expected diagnostics with rule, severity, and optional line
    - Used as data-driven assertion baseline for unit tests
    - _Requirements: 14.2, 14.6, 15.15_

- [ ] 17. Integration tests
  - [ ] 17.1 Write MCP server integration tests
    - Create `tests/integration/mcp-server.test.ts`
    - Test server starts and all offline tools operate without DEVTO_API_KEY
    - Use official SDK client/transport for tool invocation
    - Test structured response shapes match output schemas
    - Spawned stdio smoke test to detect accidental stdout logging
    - _Requirements: 2.1, 2.2, 15.11_

  - [ ] 17.2 Write tool annotation integration tests
    - Create `tests/integration/tool-annotations.test.ts`
    - Assert `tools/list` exposes exactly the five designed tools and no publish/CRUD/browse tools
    - Verify all 5 tools have correct annotations matching declared values
    - Verify readOnlyHint, destructiveHint, idempotentHint, openWorldHint per tool
    - _Requirements: 12.1, 12.2, 12.3, 12.6, 12.7, 15.13, 17.1_

  - [ ] 17.3 Write Git integration tests
    - Create `tests/integration/git-changed-files.test.ts`
    - Test with real git repository (init, add, commit, modify)
    - Test staged, unstaged, untracked detection
    - Test base-relative diff detection
    - _Requirements: 15.9_

  - [ ] 17.4 Write Forem API mock integration tests
    - Create `tests/integration/forem-api-mock.test.ts`
    - Use MSW to mock Forem API endpoints
    - Test full create_devto_draft flow end-to-end with mocked API
    - Test retry behavior with mock 429/5xx responses
    - Test published:false enforcement in API request body
    - Test raw frontmatter is absent from outgoing body_markdown
    - Test blocking diagnostics prevent all network calls
    - Test missing API key, redirect refusal, invalid response, bounded response body, and secret redaction
    - _Requirements: 15.14_

- [ ] 18. CI configuration
  - [ ] 18.1 Create GitHub Actions CI workflow
    - Create `.github/workflows/ci.yml`
    - Run on push and pull requests
    - Use Node.js version satisfying >=24 requirement
    - Steps: checkout, `npm ci`, typecheck, build, test with coverage
    - Fail build on any test failure
    - Produce machine-readable JUnit/JSON results and lcov coverage report
    - Enforce 90% minimum coverage threshold and 100% branch coverage for `src/path-resolver.ts`
    - Document and keep the offline suite under the design time budget (<30s target)
    - Ensure fully offline, no DEVTO_API_KEY needed
    - _Requirements: 1.7, 16.2, 16.3, 16.4, 16.5, 16.7_

- [ ] 19. Submission documentation and secret safety
  - [ ] 19.1 Write the public README
    - Explain that the external system is live Dev.to through the official Forem API
    - Explain what Kiro cannot do without this MCP and the value of local validate → fix → real draft
    - Document prerequisites, install/build commands, Kiro MCP configuration, all five tools, and offline-vs-live behavior
    - Document `DEVTO_API_KEY`, `DEVTO_API_BASE_URL`, `ARTICLES_ROOT`, and workspace-root configuration without including real values
    - Include example prompts and the end-to-end demo flow
    - Include test/coverage commands, architecture summary, safety guarantees, limitations, and demo video link placeholder
    - _Requirements: 18.1, 18.2, 18.9_

  - [ ] 19.2 Add environment and repository safety files
    - Create `.env.example` containing placeholders only
    - Create/update `.gitignore` for `.env`, coverage, build output, logs, and demo temporary files
    - Add a documented pre-publication secret scan/check
    - Confirm the `.kiro/specs/devto-article-mcp/` requirements, design, and tasks are included
    - _Requirements: 11.3, 18.9, 18.10, 18.11_

  - [ ] 19.3 Add operator runbook and demo article
    - Create `docs/runbook.md` covering setup, offline validation, fix preview/apply, live draft creation, troubleshooting, and safe cleanup
    - Create a dedicated safe-to-show `articles/demo.md` with one deterministic invalid tag (for example `dev-to`) and an explicit confirmed replacement (`devto`) for the recorded flow
    - Ensure the demo article contains no private content and is otherwise valid for draft creation after the fix
    - Document that the live tool always creates an unpublished draft and never exposes publish
    - _Requirements: 11.2, 11.6, 18.3, 18.4_

- [ ] 20. Live external integration verification
  - [ ] 20.1 Add explicit live draft smoke command
    - Add `npm run smoke:live-draft -- articles/demo.md`
    - Require `DEVTO_API_KEY`; use production Forem endpoint by default
    - Use the official MCP client over stdio to invoke the built `create_devto_draft` tool, create exactly one unpublished draft, and print only safe returned ID/URL fields
    - Keep this command out of default tests and CI because it has a real external side effect
    - _Requirements: 11.1, 11.7, 11.11, 11.12, 18.2, 18.3_

  - [ ] 20.2 Perform manual Kiro end-to-end verification
    - Configure the custom local MCP server in Kiro with the API key supplied via environment configuration
    - From Kiro, validate `articles/demo.md`, show the actionable path/line/rule Diagnostic, preview the invalid-tag replacement, explicitly confirm it, and revalidate
    - From Kiro, invoke `create_devto_draft` against the production Forem endpoint
    - Verify the returned ID/URL opens a real Dev.to draft and that it remains unpublished
    - Record evidence without displaying the API key, environment values, authorization headers, or unrelated account data
    - _Requirements: 18.2, 18.3, 18.4, 18.5, 18.6, 18.8, 18.11, 18.12_

  - [ ] 20.3 Produce and publish the demo video
    - Create `docs/demo/README.md` and `docs/demo/video-slideshow.md` with beat table, capture checklist, and rebuild notes
    - Create `docs/demo/captures/` for redacted stills and final video assets; add a reproducible local build command if using a slideshow
    - Target 30–60 seconds and keep the video under 3 minutes
    - Capture the actual Kiro tool interaction and live response, showing Kiro → custom MCP → local validation/fix → live Forem API → real unpublished Dev.to draft
    - Do not use mocked responses, hardcoded IDs, or fabricated output in the recorded proof
    - Publish the video and replace the README video placeholder with the final URL
    - _Requirements: 18.6, 18.7, 18.8, 18.11, 18.12_

  - [ ] 20.4 Prepare public repository submission
    - Confirm the repository contains source, tests, `.kiro`, README, environment example, runbook, and demo documentation
    - Confirm no secrets exist in tracked files or visible demo frames
    - Confirm repository visibility is public and all README setup steps work from a clean clone
    - _Requirements: 18.1, 18.9, 18.10, 18.11_

- [ ] 21. Final checkpoint - Submission ready
  - Run typecheck, build, full offline tests, coverage, and a clean-clone setup check
  - Verify the real unpublished draft and demo video URLs
  - Confirm CI passes and the public repository contains no secrets

- [ ]* 22. Phase 2 Liquid detection
  - [ ]* 22.1 Implement Liquid tag detection behind a feature flag
    - Create `src/rules/liquid.ts` with `liquid.detected`
    - Scan text nodes outside inline/fenced code; report found and unclosed tags
    - Register behind an explicit feature flag (for example `PHASE2_LIQUID=true`) disabled by default
    - Add positive/negative fixtures, unit tests, and property coverage for Liquid detection only
    - _Requirements: 9.1, 9.2, 17.5_

## Notes

- Only Phase 2 tasks marked with `*` are optional; all Submission MVP tests and live integration tasks are required
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation at natural boundaries
- Property tests validate universal correctness properties from the design document
- Unit tests validate specific examples, edge cases, and boundary conditions
- The design uses TypeScript throughout; all implementation follows TypeScript idioms
- Phase 2 is Liquid-only (`liquid.detected`); `body.too_short` is part of Submission MVP body rules
- All 5 MCP tools are registered at startup regardless of API key presence
- The test suite is fully offline by default; live integration is a separate manual smoke command

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.3"] },
    { "id": 1, "tasks": ["1.2", "2.1", "3.1"] },
    { "id": 2, "tasks": ["2.2", "3.2", "3.3", "4.1", "5.1", "16.1"] },
    { "id": 3, "tasks": ["4.2", "5.2", "5.3", "5.4", "5.5", "7.1"] },
    { "id": 4, "tasks": ["7.2", "7.3", "7.4", "7.5", "7.6", "16.2"] },
    { "id": 5, "tasks": ["7.7", "7.8", "7.9", "7.10", "7.11", "8.1"] },
    { "id": 6, "tasks": ["8.2", "8.3", "8.5", "8.6", "8.8", "10.1"] },
    { "id": 7, "tasks": ["8.4", "10.2", "10.3", "11.1", "12.1", "12.2"] },
    { "id": 8, "tasks": ["11.2", "12.3", "12.4"] },
    { "id": 9, "tasks": ["11.3", "11.4", "11.5", "13.1"] },
    { "id": 10, "tasks": ["8.7", "13.2", "14.1", "14.2"] },
    { "id": 11, "tasks": ["17.1", "17.2", "17.3", "17.4"] },
    { "id": 12, "tasks": ["18.1", "19.1", "19.2", "19.3"] },
    { "id": 13, "tasks": ["20.1"] },
    { "id": 14, "tasks": ["20.2"] },
    { "id": 15, "tasks": ["20.3"] },
    { "id": 16, "tasks": ["20.4", "21"] },
    { "id": 17, "tasks": ["22.1"], "optional": true }
  ]
}
```
