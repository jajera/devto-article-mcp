# Requirements Document

## Introduction

This document defines the requirements for a custom MCP (Model Context Protocol) server that validates local Dev.to Markdown articles before they are pushed, explains failures with actionable diagnostics, applies safe local fixes, and connects Kiro to the real Dev.to system by creating an unpublished draft through the official Forem API. Draft creation is a required submission capability but an optional user operation; the offline validation and fixing tools continue to work without an API key.

## Glossary

- **MCP_Server**: The Model Context Protocol server that exposes validation, fix, and draft-creation tools to MCP clients
- **Article**: A local Markdown file located under the configured articles directory that contains YAML frontmatter and a Markdown body intended for publication on Dev.to
- **Frontmatter**: A YAML metadata block delimited by `---` at the start of an Article file, containing fields such as title, tags, published, canonical_url, cover_image, series, and description
- **Diagnostic**: A structured report item containing file path, line number, rule identifier, severity level, and a human-readable message describing a validation finding
- **Forem_API**: The official REST API provided by Dev.to ([https://dev.to/api](https://dev.to/api)) for creating and managing articles
- **Validator**: The component within the MCP_Server responsible for parsing and checking Articles against the defined rule catalog
- **Fixer**: The component within the MCP_Server responsible for applying safe, non-destructive normalizations to Article frontmatter
- **Draft**: An unpublished article created on Dev.to via the Forem_API with `published: false`
- **Rule_Catalog**: The stable set of named validation rules with defined identifiers and severity levels
- **Articles_Root**: The configurable relative directory path (default `articles`) under which Article files are located
- **Liquid_Tag**: A Dev.to-specific template embed using `{% … %}` syntax within the Markdown body
- **Tool_Annotation**: MCP metadata hints (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) declared on each exposed tool
- **Operational_Error**: A failure to perform an operation, such as an unreadable file, unsafe path, unavailable Git repository, missing credential, or network failure; distinct from an Article validation failure
- **Workspace_Root**: The trusted root directory supplied by the MCP host or, when unavailable, the MCP_Server process working directory
- **MCP_SDK**: The official Model Context Protocol TypeScript SDK published as `@modelcontextprotocol/sdk`
- **External_System**: The live Dev.to service reached through the Forem_API; test doubles do not satisfy this definition for the submission demonstration
- **Submission_MVP**: The minimum challenge submission: offline validation and fixing plus a working live `create_devto_draft` connection demonstrated end-to-end in Kiro

## Requirements

### Requirement 1: Technology Platform

**User Story:** As a maintainer, I want the MCP server built on the official TypeScript MCP SDK and a currently supported Node.js runtime, so that the implementation stays compatible with MCP clients and receives upstream fixes.

#### Acceptance Criteria — Technology

1. THE MCP_Server SHALL be implemented in TypeScript
2. THE MCP_Server SHALL target Node.js 20 LTS or newer as its supported runtime
3. THE MCP_Server SHALL use the official MCP_SDK package `@modelcontextprotocol/sdk` at the latest stable release available when dependencies are installed (currently 1.29.0 or newer within the supported 1.x line)
4. THE MCP_Server SHALL declare and use the MCP_SDK required peer dependency `zod` at a version compatible with the installed MCP_SDK (`^3.25 || ^4.0`)
5. THE MCP_Server SHALL use the MCP_SDK stdio transport for local IDE/agent integration
6. THE MCP_Server SHALL NOT use unofficial MCP SDKs, forks, or hand-rolled MCP protocol implementations as the primary protocol layer
7. Continuous integration SHALL execute against a Node.js version that satisfies the stated runtime requirement

### Requirement 2: Server Startup Without API Key

**User Story:** As an author, I want the MCP server to start and perform validation without requiring a Dev.to API key, so that I can get feedback on my articles in any environment.

#### Acceptance Criteria — Startup

1. THE MCP_Server SHALL start and expose all offline validation tools when no `DEVTO_API_KEY` environment variable is set
2. WHILE no `DEVTO_API_KEY` is configured, THE MCP_Server SHALL continue exposing `create_devto_draft` and SHALL return a clear Operational_Error if it is invoked
3. THE MCP_Server SHALL read configuration from environment variables `ARTICLES_ROOT`, `DEVTO_API_KEY`, `DEVTO_API_BASE_URL`, and `LOG_LEVEL` with defined defaults
4. THE MCP_Server SHALL use `articles` as the default value for `ARTICLES_ROOT` when no override is provided
5. THE MCP_Server SHALL use `https://dev.to/api` as the default `DEVTO_API_BASE_URL`
6. THE MCP_Server SHALL resolve all relative file paths against the Workspace_Root
7. THE MCP_Server SHALL use local stdio as its primary MCP transport

### Requirement 3: Single Article Validation

**User Story:** As an author, I want to validate a single local Markdown file by path, so that I can get immediate feedback on a specific article I am editing.

#### Acceptance Criteria — Single Article

1. WHEN a file path is provided to `validate_article`, THE Validator SHALL read the file from disk and return structured Diagnostics
2. WHEN the specified file does not exist or is not readable, THE Validator SHALL return an operational error distinct from validation failures
3. THE Validator SHALL return zero or more Diagnostics each containing: file path, line number, rule identifier, severity (error, warning, or info), and a human-readable message
4. THE Validator SHALL produce deterministic output: the same file and configuration produce the same ordered Diagnostics on every invocation
5. THE Validator SHALL never modify the file being validated
6. THE Validator SHALL reject paths that escape the Workspace_Root through absolute paths outside the root, `..` traversal, or symbolic-link resolution
7. WHEN a file is not valid UTF-8 or exceeds the documented maximum file size, THE Validator SHALL return an Operational_Error

### Requirement 4: Batch Article Validation

**User Story:** As an author, I want to validate all articles in a directory at once, so that I can check the entire repository before pushing.

#### Acceptance Criteria — Batch

1. WHEN `validate_articles` is invoked with a directory argument, THE Validator SHALL recursively scan for `*.md` files under that directory
2. WHEN `validate_articles` is invoked without a directory argument, THE Validator SHALL default to the configured Articles_Root
3. THE Validator SHALL validate each discovered file independently so that one malformed Article does not prevent remaining files from being validated
4. THE Validator SHALL return Diagnostics grouped by file path with nested articles receiving the same validation as top-level articles
5. IF no Markdown files are found in the target directory, THEN THE Validator SHALL return an empty result set without error
6. THE Validator SHALL sort files lexically by normalized repository-relative path before validation
7. THE Validator SHALL reject a requested directory outside the Workspace_Root

### Requirement 5: Changed-Files-Only Validation

**User Story:** As an author, I want to validate only articles that have been added or modified relative to a Git base, so that I can focus on what changed before pushing.

#### Acceptance Criteria — Changed Files

1. WHEN `validate_changed_articles` is invoked without a base reference, THE Validator SHALL identify staged, unstaged, and untracked Markdown files under Articles_Root
2. WHEN a base reference is provided, THE Validator SHALL include Markdown files added or modified between that reference and the current working tree, including staged, unstaged, and untracked changes
3. THE Validator SHALL exclude deleted files and files outside Articles_Root
4. THE Validator SHALL validate only the identified changed files and return Diagnostics for those files
5. IF Git is not available, the Workspace_Root is not a Git repository, or the supplied base reference is invalid, THEN THE Validator SHALL return an Operational_Error with an actionable message
6. IF no changed Article files are found, THEN THE Validator SHALL return a successful empty result

### Requirement 6: Frontmatter Validation Rules

**User Story:** As an author, I want the validator to catch frontmatter issues that would break publishing, so that I can fix them before pushing.

#### Acceptance Criteria — Frontmatter

1. WHEN a file does not begin with a valid `---` YAML block, THE Validator SHALL report rule `frontmatter.missing` at severity error
2. WHEN the YAML block fails to parse, THE Validator SHALL report rule `frontmatter.invalid_yaml` at severity error with the parse error detail
3. WHEN the `title` field is missing or empty, THE Validator SHALL report rule `title.missing` at severity error
4. WHEN the `title` field exceeds 128 characters, THE Validator SHALL report rule `title.too_long` at severity error
5. WHEN the `published` field is present and is not a boolean value, THE Validator SHALL report rule `published.invalid_type` at severity error
6. WHEN the `canonical_url` field is present and is not an absolute http or https URL without spaces, THE Validator SHALL report rule `canonical_url.invalid` at severity error
7. WHEN the `cover_image` field is present and is not an absolute http or https URL, THE Validator SHALL report rule `cover_image.not_absolute` at severity error
8. WHEN unrecognized frontmatter keys are present, THE Validator SHALL report rule `frontmatter.unknown_key` at severity warning
9. THE Validator SHALL use a standards-compliant YAML parser and SHALL NOT parse frontmatter using line matching or shell word splitting
10. THE Validator SHALL require the opening delimiter at the start of the file and a matching closing delimiter, and SHALL never interpret Markdown body content as frontmatter
11. WHEN the YAML parser provides a location, THE `frontmatter.invalid_yaml` Diagnostic SHALL include its line and column
12. THE Validator SHALL recognize `title`, `published`, `tags`, `canonical_url`, `cover_image`, `series`, `description`, `date`, `id`, and `devto_id` without producing `frontmatter.unknown_key`
13. WHEN `series` or `description` is present with a non-string value, THE Validator SHALL report a field-specific type error
14. WHEN `id` or `devto_id` is present, THE Validator SHALL validate its type but SHALL NOT use it to update remote content

### Requirement 7: Tag Validation Rules

**User Story:** As an author, I want the validator to enforce Dev.to tag constraints, so that my articles pass platform requirements on first push.

#### Acceptance Criteria — Tags

1. WHEN the `tags` field is missing from frontmatter, THE Validator SHALL report rule `tags.missing` at severity error
2. WHEN more than 4 tags are specified, THE Validator SHALL report rule `tags.too_many` at severity error
3. WHEN a tag contains characters other than alphanumeric (`^[a-zA-Z0-9]+$`), THE Validator SHALL report rule `tags.alphanumeric` at severity error
4. WHEN a tag entry is blank after trimming, THE Validator SHALL report rule `tags.empty` at severity error
5. WHEN duplicate tags exist after trimming and case-insensitive comparison, THE Validator SHALL report rule `tags.duplicate` at severity error
6. WHEN a tag exceeds 30 characters, THE Validator SHALL report rule `tags.too_long` at severity error
7. THE Validator SHALL support tags specified as YAML sequences, flow arrays, quoted lists, and comma-separated scalar forms
8. THE Validator SHALL preserve original tag casing in Diagnostics and SHALL NOT require lowercase tags

### Requirement 8: Body and Asset Validation Rules

**User Story:** As an author, I want the validator to catch body content issues that will fail or degrade on Dev.to, so that my articles render correctly after publishing.

#### Acceptance Criteria — Body and Assets

1. WHEN the Markdown body after frontmatter is missing or blank, THE Validator SHALL report rule `body.empty` at severity error
2. WHEN an inline image reference does not use an absolute `http` or `https` URL, THE Validator SHALL report rule `image.not_absolute` at severity error with the line number
3. WHEN an inline image is missing alt text, THE Validator SHALL report rule `image.missing_alt` at severity warning with the line number
4. WHEN the body contains a level-1 Markdown heading (`#`), THE Validator SHALL report rule `heading.h1_in_body` at severity warning with the line number
5. WHEN the body content is extremely short (fewer than 50 characters of non-whitespace text excluding frontmatter), THE Validator SHALL report rule `body.too_short` at severity warning

### Requirement 9: Liquid Tag Detection (Phase 2)

**User Story:** As an author, I want the validator to detect and report Liquid template tags in my article body, so that I am aware of embedded content that requires platform rendering.

#### Acceptance Criteria — Liquid Tags

1. WHEN a `{% … %}` Liquid tag is detected in the body, THE Validator SHALL report rule `liquid.detected` at severity info with the line number and tag name
2. WHEN an obviously unclosed Liquid block is detected, THE Validator SHALL report rule `liquid.detected` at severity warning

### Requirement 10: Safe Article Fixing

**User Story:** As an author, I want to automatically fix safe frontmatter issues in my articles, so that I can resolve trivial formatting problems without manual editing.

#### Acceptance Criteria — Fixing

1. WHEN `fix_article` is invoked without explicit apply confirmation, THE Fixer SHALL return a structured preview of proposed changes without modifying the file
2. THE Fixer SHALL only apply unambiguous formatting and normalization fixes automatically (whitespace normalization, tag trimming, frontmatter formatting)
3. WHEN a fix involves removing excess tags, renaming invalid tags, changing URLs, or altering publication state, THE Fixer SHALL mark the change as ambiguous and SHALL require explicit apply confirmation
4. THE Fixer SHALL preserve body content, comments, and unrelated frontmatter fields when applying fixes
5. THE Fixer SHALL use atomic file replacement so that a failed write cannot leave an Article partially written
6. THE Fixer SHALL accept apply confirmation only for the exact previewed file state and proposed change set; if the file changed after preview, THE Fixer SHALL refuse the write and require a new preview
7. AFTER applying fixes, THE Fixer SHALL revalidate the Article and return the resulting Diagnostics
8. THE Fixer SHALL apply no changes when the proposed change set is empty

### Requirement 11: Live Draft Creation on Dev.to

**User Story:** As an author, I want Kiro to send a validated local article to the real Dev.to service as a draft, so that the MCP integration bridges my repository to an external publishing system without making the article public.

#### Acceptance Criteria — Draft Creation

1. WHEN `create_devto_draft` is invoked with a valid file path and a `DEVTO_API_KEY` is configured, THE MCP_Server SHALL create an unpublished draft via the Forem_API
2. THE MCP_Server SHALL always set `published: false` when creating a draft regardless of the frontmatter `published` value
3. THE MCP_Server SHALL never expose the `DEVTO_API_KEY` in Diagnostics, logs, error messages, or tool responses
4. IF the Forem_API returns an error, THEN THE MCP_Server SHALL return a structured error with HTTP status and the API error message
5. BEFORE making a network request, THE MCP_Server SHALL run offline validation and SHALL refuse draft creation when blocking errors exist
6. THE `create_devto_draft` tool SHALL NOT expose a parameter capable of setting `published: true`
7. WHEN draft creation succeeds, THE MCP_Server SHALL return the remote article identifier, title, and draft URL or path
8. THE MCP_Server SHALL NOT modify the local Article after draft creation
9. IF the request times out, receives HTTP 429, or receives a retryable 5xx response, THEN THE MCP_Server SHALL retry with bounded exponential backoff, respect `Retry-After` when present, and report failure after exhausting retries
10. THE MCP_Server SHALL NOT automatically retry non-rate-limited 4xx responses
11. THE MCP_Server SHALL send the draft request to the configured live Forem_API endpoint and SHALL NOT return hardcoded or fabricated success data
12. WHEN the Forem_API returns a successful create response, THE MCP_Server SHALL validate and return identifiers and URLs from that response rather than generating them locally
13. THE Submission_MVP SHALL include this capability even though users MAY run all offline tools without configuring `DEVTO_API_KEY`

### Requirement 12: MCP Tool Annotations and Protocol Compliance

**User Story:** As an MCP client developer, I want tools to declare proper annotations and follow protocol rules, so that clients can safely invoke tools with correct expectations.

#### Acceptance Criteria — MCP Protocol

1. THE MCP_Server SHALL declare `readOnlyHint: true` on `validate_article`, `validate_articles`, and `validate_changed_articles` tools
2. THE MCP_Server SHALL declare `destructiveHint: false` and `idempotentHint: true` on all validation tools
3. THE MCP_Server SHALL declare `openWorldHint: true` on `create_devto_draft` to indicate network access
4. THE MCP_Server SHALL use stdout exclusively for MCP protocol messages and stderr exclusively for log output
5. THE MCP_Server SHALL accept file path arguments as the primary input for all tools
6. THE MCP_Server SHALL declare `readOnlyHint: false`, `destructiveHint: true`, `idempotentHint: true`, and `openWorldHint: false` on `fix_article`
7. THE MCP_Server SHALL declare `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`, and `openWorldHint: true` on `create_devto_draft`
8. THE MCP_Server SHALL return structured tool results rather than relying on free-form prose

### Requirement 13: Validation Result Contract

**User Story:** As an MCP client, I want a stable structured result schema, so that I can reliably summarize findings and offer fixes.

#### Acceptance Criteria — Result Contract

1. EVERY validation result SHALL include overall status (`pass`, `warning`, or `fail`), files scanned count, error count, warning count, and per-file results
2. EVERY Diagnostic SHALL include severity, normalized repository-relative path, stable rule identifier, and message
3. WHEN available, A Diagnostic SHALL include line and column
4. WHEN applicable, A Diagnostic SHALL include a fix hint and whether the issue is automatically fixable
5. THE Validator SHALL sort Diagnostics by normalized path, line, column, and rule identifier
6. Batch validation SHALL return all discovered Diagnostics rather than stopping at the first validation failure
7. Operational_Errors SHALL be represented separately from Article Diagnostics

### Requirement 14: Test Fixtures

**User Story:** As a developer, I want comprehensive test fixture files shipped with the project, so that validation rules can be verified against known inputs.

#### Acceptance Criteria — Test Fixtures

1. THE MCP_Server project SHALL include test fixture Markdown files covering: valid article, missing frontmatter, invalid YAML frontmatter, missing title, missing tags, tags with invalid characters, more than four tags, empty tags, duplicate tags, YAML sequence tags, comma-separated tags, relative cover_image, relative inline images, nested path articles, and empty body
2. WHEN validation rules are executed against the fixture files, THE Validator SHALL produce expected Diagnostics matching the documented Rule_Catalog
3. THE test fixtures SHALL be located under a dedicated test directory within the project repository
4. THE test fixtures SHALL include at least one Article that triggers no Diagnostics to guard against false positives
5. THE test fixtures SHALL include Articles that trigger multiple distinct rules simultaneously to verify Diagnostic aggregation and ordering
6. EACH fixture SHALL have a documented expected-result record (expected rules, severities, and where available line/column) used as the assertion baseline

### Requirement 15: Automated Test Coverage

**User Story:** As a maintainer, I want extensive automated tests across every rule and scenario, so that validation behavior is verified automatically and protected against regressions.

#### Acceptance Criteria — Coverage

1. THE test suite SHALL include at least one positive case (rule does not fire on valid input) and one negative case (rule fires on invalid input) for EVERY rule in the Rule_Catalog
2. THE test suite SHALL assert stable rule identifiers, severities, deterministic ordering, and line/column locations where available
3. THE test suite SHALL verify each tag input form independently: YAML block sequence, YAML flow array, single quoted scalar, double quoted scalar, and comma-separated scalar
4. THE test suite SHALL verify tag rules for boundary conditions: exactly 4 tags (pass), 5 tags (fail), a 30-character tag (pass), a 31-character tag (fail), and case-insensitive duplicate detection
5. THE test suite SHALL verify frontmatter boundary handling, including missing closing delimiter, delimiters not at file start, and body content that resembles frontmatter
6. THE test suite SHALL verify path safety: absolute paths outside the Workspace_Root, `..` traversal, and symbolic-link escape are rejected as Operational_Errors
7. THE test suite SHALL verify file handling: non-existent file, unreadable file, invalid UTF-8, and files exceeding the maximum size are reported as Operational_Errors distinct from Diagnostics
8. THE test suite SHALL verify batch validation over nested directories, empty directories, and directories mixing valid and invalid Articles, confirming one failing file does not abort the batch
9. THE test suite SHALL verify changed-file detection for staged, unstaged, untracked, deleted, nested, and out-of-root changes, plus the not-a-Git-repository and invalid-base-reference Operational_Errors
10. THE test suite SHALL verify the Fixer for: preview-without-write, safe automatic fixes, ambiguous fixes requiring confirmation, stale-preview rejection, empty change set, atomic replacement, preservation of body and unrelated fields, and post-fix revalidation
11. THE test suite SHALL verify that the MCP_Server starts and all offline tools operate without `DEVTO_API_KEY`
12. THE test suite SHALL verify the validation Result Contract shape, including status computation, counts, deterministic ordering, and separation of Operational_Errors from Diagnostics
13. THE test suite SHALL verify MCP Tool_Annotations match the declared values for every exposed tool
14. Draft-creation tests SHALL mock the Forem_API and SHALL NOT use the live network in the default suite, covering: success, `published: false` enforcement, refusal when blocking errors exist, missing-key Operational_Error, retry/backoff on timeout/429/5xx, no retry on non-rate-limited 4xx, and absence of any API key in outputs
15. THE Diagnostic assertions SHALL be data-driven from the per-fixture expected-result records so new rules require corresponding expected results

### Requirement 16: Automated Test Execution

**User Story:** As a maintainer, I want tests to run automatically and reproducibly, so that coverage is enforced continuously rather than manually.

#### Acceptance Criteria — Execution

1. THE project SHALL expose a single documented command that runs the complete automated test suite
2. THE default test run SHALL be fully offline and deterministic, requiring no network access and no `DEVTO_API_KEY`
3. THE project SHALL run the automated test suite in continuous integration on pushes and pull requests
4. THE continuous integration run SHALL fail the build when any test fails
5. THE test suite SHALL produce a machine-readable result and a coverage report
6. THE project SHALL document and enforce a minimum coverage threshold for the Validator and Fixer components
7. THE test suite SHALL complete within a documented time budget suitable for pre-push and CI use

### Requirement 17: Scope Boundaries

**User Story:** As a maintainer, I want the MCP server to remain focused on repository validation, so that it does not become another broad remote API client.

#### Acceptance Criteria — Scope

1. THE MCP_Server SHALL NOT expose remote browse, search, comment, reaction, reading-list, organization, delete, update, or publish tools
2. THE MCP_Server SHALL NOT replace the repository's existing push-time validation or publishing workflow
3. THE MCP_Server SHALL implement validation directly against local files and SHALL NOT wrap an external Dev.to command-line tool
4. THE Submission_MVP SHALL consist of offline validation, structured Diagnostics, safe local fixing, and live draft creation through the External_System
5. Liquid_Tag detection SHALL be treated as a Phase 2 capability
6. THE MCP_Server SHALL remain useful in offline-only mode, but offline-only mode SHALL NOT be presented as the complete challenge submission

### Requirement 18: Challenge Submission and End-to-End Demonstration

**User Story:** As a reviewer, I want to see Kiro use the custom MCP server to connect local content to a real external system, so that I can verify the integration enables a meaningful capability that Kiro does not have by itself.

#### Acceptance Criteria — Submission

1. THE submission SHALL include the custom MCP_Server implementation and SHALL NOT substitute a pre-built community MCP server
2. THE demonstrated External_System SHALL be the live Dev.to service accessed through the Forem_API
3. THE end-to-end demonstration SHALL begin with an Article in the local repository, invoke MCP tools from Kiro, and finish with a real unpublished Dev.to Draft returned by the External_System
4. THE demonstrated flow SHALL include validation, at least one actionable Diagnostic, correction or confirmed fixing, revalidation, and `create_devto_draft`
5. THE demonstration SHALL show the returned draft identifier or URL and the resulting draft in Dev.to while keeping it unpublished
6. THE demonstration SHALL use a real API response and SHALL NOT use mocked, hardcoded, prerecorded fake, or fabricated Forem data as proof of the connection
7. THE demo video SHALL target 30–60 seconds and SHALL NOT exceed 3 minutes
8. THE demo video SHALL show the complete flow from Kiro invoking the MCP_Server through the Forem_API connection to the final Draft output
9. THE public GitHub repository SHALL contain the MCP_Server source, the `.kiro` specification folder, and a README explaining the external connection, setup, tools, demonstrated project, and end-to-end flow
10. THE repository SHALL provide an environment-variable example with placeholders and SHALL NOT commit `DEVTO_API_KEY` or any other secret
11. THE demo capture SHALL redact the API key, terminal environment values, private account data, and any unrelated secret
12. Automated tests MAY mock the Forem_API, but the final demo video SHALL use the live External_System
