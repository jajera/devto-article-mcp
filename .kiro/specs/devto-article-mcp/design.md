# Design Document

## Overview

This design describes a custom MCP (Model Context Protocol) server implemented in TypeScript that validates local Dev.to Markdown articles, applies safe fixes, and connects Kiro to the live Dev.to service by creating unpublished drafts via the Forem API. Validation and fixing remain offline-first and require no API key; live draft creation is optional per invocation but required in the challenge Submission MVP.

The system is structured as a single Node.js process exposing 5 MCP tools through the official `@modelcontextprotocol/sdk` stdio transport. The core validation pipeline is purely functional — reading files, parsing frontmatter and body, running a deterministic rule catalog, and returning structured diagnostics. The fixer component adds atomic file replacement with preview-confirm semantics. Draft creation is the live external-system bridge included in the Submission MVP.

**Key Design Decisions:**

1. **Offline-first core, live integration path** — All validation and fixing works without network access or API keys. The Forem API client is isolated and activated only when `create_devto_draft` is explicitly invoked with a configured key.
2. **Deterministic, sorted diagnostics** — The rule engine produces stable output regardless of execution order by sorting results by path, line, column, and rule ID.
3. **Atomic file writes** — The fixer writes to a temporary file then renames, preventing partial writes on failure.
4. **Strict path safety** — All file access is validated against the workspace root before any I/O, rejecting traversal and symlink escapes.
5. **Stable rule catalog** — Rule identifiers are constants; adding rules never changes existing IDs.
6. **Draft payload cannot inherit publish state** — Draft creation strips local frontmatter from `body_markdown` and sends parsed metadata separately with `published: false`, preventing frontmatter from overriding the draft flag.
7. **Official structured MCP tools** — Tools use `registerTool`, Zod input/output schemas, `structuredContent`, and standard MCP annotations from the supported official SDK.
8. **Challenge-verifiable connection** — The submission demo uses the real Forem API and shows the returned unpublished draft in Dev.to; mocked responses are limited to automated tests.

## Challenge Alignment

The external system is **Dev.to**, reached through its official Forem REST API. The integration enables Kiro to take a repository-native article through local policy validation and safe fixing, then create a real remote draft without exposing a publish operation.

```text
Local Article
  → Kiro invokes custom MCP tools
  → offline validate / fix / revalidate
  → create_devto_draft
  → live Forem API
  → real unpublished Dev.to draft ID + URL
```

The local validator alone is not considered the complete challenge demonstration. The final submission proves the external connection by invoking `create_devto_draft` against Dev.to and displaying the resulting draft.

## Architecture

```mermaid
graph TB
    subgraph "MCP Client (IDE/Agent)"
        Client[MCP Client]
    end

    subgraph "MCP Server Process (stdio)"
        Transport[StdioServerTransport]
        Server[McpServer]
        
        subgraph "Tool Handlers"
            VA[validate_article]
            VAS[validate_articles]
            VCA[validate_changed_articles]
            FA[fix_article]
            CD[create_devto_draft]
        end

        subgraph "Core Engine"
            PathResolver[Path Resolver & Safety]
            FileReader[File Reader]
            Parser[Frontmatter Parser]
            MarkdownParser[Markdown AST Parser]
            RuleEngine[Rule Engine]
            DiagCollector[Diagnostic Collector & Sorter]
            Pipeline[Validation Pipeline]
        end

        subgraph "Fixer Engine"
            FixPlanner[Fix Planner]
            FixPreview[Preview Generator]
            AtomicWriter[Atomic File Writer]
        end

        subgraph "Git Integration"
            GitClient[Git Changed-File Detector]
        end

        subgraph "External Integration (Submission MVP)"
            DraftBuilder[Draft Request Builder]
            ForemClient[Forem API Client]
            RetryPolicy[Retry / Backoff]
        end

        Config[Configuration Manager]
    end

    Client <-->|JSON-RPC over stdio| Transport
    Transport <--> Server
    Server --> VA & VAS & VCA & FA & CD

    VA --> Pipeline
    Pipeline --> PathResolver --> FileReader --> Parser
    Parser --> MarkdownParser --> RuleEngine --> DiagCollector
    VAS --> PathResolver
    VCA --> GitClient --> PathResolver
    FA --> PathResolver --> Parser --> FixPlanner --> FixPreview
    FA -->|apply| AtomicWriter
    CD --> Pipeline
    CD --> DraftBuilder --> ForemClient --> RetryPolicy

    Config -.-> Server
    Config -.-> ForemClient
```

### Layered Architecture

| Layer | Responsibility | Key Modules |
| ------- | --------------- | ------------- |
| **Transport** | MCP protocol, JSON-RPC over stdio | `StdioServerTransport` from SDK |
| **Tool Handlers** | Input validation (zod schemas), orchestration | One handler per tool |
| **Core Engine** | Path safety, bounded UTF-8 file reading, YAML/Markdown parsing, rule evaluation, diagnostic collection | Pure rules with isolated file-read boundary |
| **Fixer Engine** | Change planning, preview generation, atomic writes | Stateless planner + atomic I/O |
| **Git Integration** | Changed-file detection via `git` CLI | Spawns `git diff`/`git status` |
| **API Client** | Forem REST API communication with retry | HTTP client with backoff policy |
| **Configuration** | Environment variable parsing with defaults | Loaded once at startup |

### Runtime and Dependency Policy

- **Runtime baseline:** Node.js 24 LTS for development and CI, with `package.json` engines set to `>=24`. This satisfies the requirement's “Node.js 20 or newer” constraint without selecting the now-older minimum.
- **Protocol:** official stable `@modelcontextprotocol/sdk` 1.x (currently 1.29.0). Do not adopt beta v2 packages until they are stable and the design is revalidated.
- **Schemas:** Zod 4, satisfying the SDK peer dependency.
- **Parsing:** `yaml` for YAML 1.2 document parsing and `unified` + `remark-parse` for Markdown AST positions.
- **Testing:** Vitest, fast-check, and MSW; use Node built-ins for temporary directories and process spawning where practical.
- Dependencies are installed from their latest stable supported releases during initial implementation, then the exact resolved graph is committed in `package-lock.json`. Automated dependency updates must pass the full offline test suite before merge.

## Components and Interfaces

### 1. Configuration Manager

```typescript
interface ServerConfig {
  articlesRoot: string;        // Relative path, default "articles"
  workspaceRoot: string;       // Absolute path from host or cwd
  devtoApiKey: string | null;  // From DEVTO_API_KEY env
  devtoApiBaseUrl: string;     // Default "https://dev.to/api"
  logLevel: "debug" | "info" | "warn" | "error"; // Default "info"
  maxFileSizeBytes: number;    // Default 1_048_576 (1 MiB)
}

function loadConfig(env: NodeJS.ProcessEnv, cwd: string): ServerConfig;
```

At startup, the configuration manager resolves `workspaceRoot` with `realpath` and requires `articlesRoot` to be relative. Workspace resolution precedence is: host-provided root (when the MCP host supplies one) → `WORKSPACE_ROOT` / `DEVTO_WORKSPACE_ROOT` → `process.cwd()`. Invalid enum values, malformed URLs, absolute `ARTICLES_ROOT`, and non-positive file-size limits fail startup with a configuration error. The API base URL must use `http:` or `https:`; production defaults to HTTPS, while HTTP is permitted for local mocked tests. All five tools, including `create_devto_draft`, are registered even when `DEVTO_API_KEY` is absent.

### 2. Path Resolver & Safety

```typescript
/**
 * Resolves a user-provided path relative to workspace root.
 * Throws OperationalError if path escapes workspace root via:
 * - Absolute path outside root
 * - ".." traversal
 * - Symbolic link resolving outside root
 */
async function resolveSafeExistingPath(
  userPath: string,
  workspaceRoot: string
): Promise<string>; // realpath of an existing file/directory

async function resolveSafeParent(
  userPath: string,
  workspaceRoot: string
): Promise<{ targetPath: string; realParent: string }>;

function isWithinRoot(resolvedPath: string, workspaceRoot: string): boolean;
```

Containment is path-segment based (`path.relative`), never string-prefix based. Both the canonical workspace root and candidate are resolved before comparison. Directory scans do not follow symbolic-link directories. The resolver is called again immediately before a write to reduce check/use races. The implementation is intended to prevent accidental workspace escape; it does not claim to be a sandbox against an attacker concurrently replacing ancestor directories.

### 3. Bounded UTF-8 File Reader

```typescript
interface ArticleSource {
  absolutePath: string;
  relativePath: string; // normalized "/" separators
  content: string;
  bytes: Uint8Array;
  mode: number;
}

async function readArticle(
  safeAbsolutePath: string,
  workspaceRoot: string,
  maxFileSizeBytes: number
): Promise<ArticleSource>;
```

The reader opens the already-resolved regular file, rejects non-files, checks size before allocation and again after reading, and decodes with `TextDecoder("utf-8", { fatal: true })`. Errors map to `FILE_NOT_FOUND`, `FILE_UNREADABLE`, `FILE_TOO_LARGE`, or `INVALID_ENCODING`.

### 4. Frontmatter and Markdown Parsers

```typescript
interface ParsedArticle {
  frontmatter: Record<string, unknown>;
  frontmatterDocument: Document.Parsed; // preserves comments/source tokens for fixes
  frontmatterRange: { startLine: number; endLine: number };
  body: string;
  bodyStartLine: number;
  markdownAst: Root;
}

interface ParseError {
  message: string;
  line?: number;
  column?: number;
}

type ParseResult =
  | { kind: "parsed"; article: ParsedArticle }
  | { kind: "missing_frontmatter"; body: string; markdownAst: Root }
  | {
      kind: "invalid_frontmatter";
      error: ParseError;
      body: string;
      bodyStartLine: number;
      markdownAst: Root;
    };

/**
 * Parses frontmatter using YAML.parseDocument with source tokens retained.
 * Requires opening "---" at line 1 and a matching closing "---".
 * Never interprets body content as frontmatter.
 */
function parseArticle(content: string): ParseResult;
```

YAML parsing uses YAML 1.2 defaults, rejects duplicate mapping keys, permits no application-defined custom tags, and converts values with a bounded alias count. Markdown body checks use a `remark-parse` AST so headings and images inside fenced code blocks are not misclassified. Source positions are translated to original file lines using `bodyStartLine`.

Delimiter discovery is lexical and occurs before YAML parsing: after removing an optional UTF-8 BOM, line 1 must equal `---`, and the next exact delimiter line closes the block. Therefore malformed YAML can still return a parser location and a separately parsed Markdown body. A missing closing delimiter is `frontmatter.invalid_yaml`, not `frontmatter.missing`.

The frontmatter document root must be a YAML mapping. A scalar, sequence, duplicate key, unsupported tag, excessive alias expansion, or missing closing delimiter produces the `invalid_frontmatter` parse state and therefore `frontmatter.invalid_yaml`.

Body rules operate as follows:

- `body.empty` ignores whitespace only.
- `heading.h1_in_body` visits actual Markdown heading nodes with depth 1.
- Image rules visit direct image nodes and image-reference nodes whose definitions resolve locally; HTML `<img>` validation is deferred because it requires a separate HTML parser.
- `image.not_absolute` accepts only URLs parsed with `new URL()` whose protocol is `http:` or `https:`.
- `image.missing_alt` fires when alt text is absent or empty after trimming.
- Liquid detection scans text nodes outside inline/fenced code, reports the opening line, and does not make network requests.

### 5. Rule Engine

```typescript
type Severity = "error" | "warning" | "info";

interface Diagnostic {
  file: string;           // Normalized repo-relative path
  line: number;           // 1-based
  column?: number;        // 1-based, when available
  rule: string;           // Stable identifier, e.g. "title.missing"
  severity: Severity;
  message: string;
  fixHint?: string;       // Human-readable suggestion
  autoFixable?: boolean;  // Whether fix_article can handle this
}

interface RuleContext {
  filePath: string;          // Repo-relative
  parseResult: ParseResult;
  rawContent: string;
}

type Rule = (ctx: RuleContext) => Diagnostic[];

// Rule catalog — each rule is a pure function
const RULE_CATALOG: Record<string, Rule> = {
  "frontmatter.missing": checkFrontmatterMissing,
  "frontmatter.invalid_yaml": checkFrontmatterInvalidYaml,
  "frontmatter.unknown_key": checkUnknownKeys,
  "title.missing": checkTitleMissing,
  "title.invalid_type": checkTitleType,
  "title.too_long": checkTitleTooLong,
  "published.invalid_type": checkPublishedType,
  "canonical_url.invalid": checkCanonicalUrl,
  "cover_image.not_absolute": checkCoverImage,
  "tags.missing": checkTagsMissing,
  "tags.too_many": checkTagsTooMany,
  "tags.alphanumeric": checkTagsAlphanumeric,
  "tags.empty": checkTagsEmpty,
  "tags.duplicate": checkTagsDuplicate,
  "tags.too_long": checkTagsTooLong,
  "tags.invalid_type": checkTagsType,
  "body.empty": checkBodyEmpty,
  "body.too_short": checkBodyTooShort,
  "image.not_absolute": checkImageNotAbsolute,
  "image.missing_alt": checkImageMissingAlt,
  "heading.h1_in_body": checkH1InBody,
  "liquid.detected": checkLiquidTags,
  "series.invalid_type": checkSeriesType,
  "description.invalid_type": checkDescriptionType,
  "date.invalid_type": checkDateType,
  "id.invalid_type": checkIdType,
  "devto_id.invalid_type": checkDevtoIdType,
};
```

`frontmatter.missing` and `frontmatter.invalid_yaml` are produced from the corresponding `ParseResult` state. Metadata-dependent rules skip when frontmatter is missing or invalid, while body/Markdown rules may still execute against the recovered body. This keeps parser failures as Diagnostics rather than Operational Errors.

MVP registers Phase 1 rules, including `body.too_short`. Phase 2 registers only `liquid.detected`, feature-flagged and disabled by default until Phase 2 is enabled.

Tag evaluation order is exclusive: blank after trim → `tags.empty` only; else length → `tags.too_long`; else charset → `tags.alphanumeric`; then list-level `tags.too_many` / `tags.duplicate`. Diagnostic `line` defaults to the frontmatter start line when a field has no finer source location.

### 6. Validation Pipeline and Diagnostic Collector

```typescript
type OverallStatus = "pass" | "warning" | "fail";

interface FileResult {
  file: string;
  diagnostics: Diagnostic[];
}

interface OperationalError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

interface ValidationResult {
  status: OverallStatus;
  filesScanned: number;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  results: FileResult[];
  operationalErrors?: OperationalError[];
}

type ToolEnvelope<T> =
  | { ok: true; data: T }
  | { ok: false; error: OperationalError };

/**
 * Sorts diagnostics deterministically:
 * 1. By file path (lexicographic)
 * 2. By line number (ascending)
 * 3. By column (ascending, nulls last)
 * 4. By rule identifier (lexicographic)
 */
function sortDiagnostics(diagnostics: Diagnostic[]): Diagnostic[];

function computeStatus(
  diagnostics: Diagnostic[],
  operationalErrors: OperationalError[]
): OverallStatus;

async function validateOne(
  userPath: string,
  config: ServerConfig
): Promise<ValidationResult>;
```

```typescript
function discoverMarkdownFiles(directoryAbs: string, workspaceRoot: string): Promise<string[]>;
```

Recursive `*.md` discovery under a path-safe directory returns lexically sorted repo-relative paths and does not follow symlink directories. An empty discovery result is a successful empty `ValidationResult` (`filesScanned: 0`), not an error. The same empty-success shape applies when `validate_changed_articles` finds no matching files.

The pipeline performs, in order: safe path resolution, bounded read, parse, rule evaluation, deterministic sort, count/status calculation, and result-schema validation. `fail` means at least one error Diagnostic **or Operational Error**; `warning` means no errors and at least one warning; otherwise status is `pass` (info-only results remain `pass`). Operational Errors remain separate and do not masquerade as article Diagnostics. In batch results, `filesScanned` counts discovered files for which validation was attempted, including files that produced per-file Operational Errors.

### 7. Fixer Engine

```typescript
interface FixChange {
  id: string;           // Stable within this preview
  field: string;
  before: unknown;
  after: unknown;
  safe: boolean;        // true = auto-applicable, false = requires confirmation
  description: string;
}

interface FixPreviewResult {
  file: string;
  changes: FixChange[];
  hasUnsafeChanges: boolean;
  contentHash: string;  // SHA-256 of current file for staleness detection
  previewHash: string;  // SHA-256 of canonical proposed change set
}

interface FixApplyResult {
  file: string;
  applied: FixChange[];
  postFixDiagnostics: Diagnostic[];
}

/**
 * Plans fixes based on current diagnostics.
 * Safe fixes: whitespace normalization, tag trimming, frontmatter formatting.
 * Unsafe fixes: removing excess tags, renaming tags, changing URLs, altering published state.
 */
function planFixes(article: ParsedArticle, diagnostics: Diagnostic[]): FixChange[];

/**
 * Applies fixes atomically:
 * 1. Compute SHA-256 of current file; reject if !== expectedContentHash
 * 2. Write fixed content to temp file in same directory
 * 3. Rename temp file over original (atomic on POSIX)
 * 4. Revalidate and return new diagnostics
 */
async function applyFixes(
  filePath: string,
  expectedContentHash: string,
  expectedPreviewHash: string,
  decisions: Record<string, { accept: boolean; replacement?: string }>
): Promise<FixApplyResult>;
```

Apply never trusts a client-supplied change list. It rereads and reparses the file, recomputes the plan, and compares both hashes. Safe changes require the explicit apply call; ambiguous changes additionally require a decision for each change ID and a replacement where the system cannot choose one (for example, renaming an invalid tag).

Fixes mutate the parsed YAML document with source tokens retained. The body bytes are copied unchanged. Untargeted keys retain their values, order, and comments; broad whole-document “beautification” is not performed because it would conflict with preservation requirements.

If the recomputed change set is empty, apply returns success without writing. Apply never invents missing `title`/`tags`; those remain Diagnostics unless a later confirmed safe normalization applies.

Atomic replacement uses an unpredictable same-directory temporary file opened with exclusive creation, writes and `fsync`s content, preserves the original permission mode, closes the file, rechecks target containment/staleness, renames over the target, and best-effort `fsync`s the parent directory on supported platforms. Any failure closes and removes the temporary file. The implementation documents POSIX atomic-rename semantics and tests the supported runtime platforms.

### 8. Git Integration

```typescript
interface ChangedFile {
  path: string;        // Repo-relative
  status: "added" | "modified" | "untracked";
}

/**
 * Detects changed markdown files under articlesRoot.
 * Without base: staged + unstaged + untracked .md files.
 * With base: files changed between base..HEAD plus working tree changes.
 * Excludes deleted files and files outside articlesRoot.
 */
async function getChangedArticles(
  workspaceRoot: string,
  articlesRoot: string,
  base?: string
): Promise<ChangedFile[]>;
```

Git is invoked without a shell and with NUL-delimited output. Without a base, parse `git status --porcelain=v1 -z --untracked-files=all -- <articlesRoot>`. With a base, first verify `${base}^{commit}` using `git rev-parse --verify --end-of-options`, capture the returned full commit object ID, and use that trusted object ID (not the raw user argument) in `git diff --name-status -z --diff-filter=AMR <objectId> -- <articlesRoot>`. Combine that diff with untracked files from status. The parser handles the extra old/new path fields in rename records. Renames whose destination is Markdown are treated as changed; deletions are excluded. Results are deduplicated, path-checked, restricted to `.md` (case-sensitive), and lexically sorted.

### 9. Forem Draft Request Builder and API Client

```typescript
interface DraftCreateRequest {
  title: string;
  bodyMarkdown: string;
  tags?: string;
  series?: string;
  mainImage?: string;
  canonicalUrl?: string;
  description?: string;
}

function buildDraftRequest(article: ParsedArticle): DraftCreateRequest;

interface DraftCreateResponse {
  id: number;
  title: string;
  url: string;      // e.g. "https://dev.to/user/article-slug-1234"
  path: string;     // e.g. "/user/article-slug-1234"
}

interface RetryConfig {
  maxRetries: number;         // Default 3
  initialDelayMs: number;     // Default 1000
  maxDelayMs: number;         // Default 30000
  backoffFactor: number;      // Default 2
}

/**
 * Creates an unpublished draft on Dev.to.
 * Always sets published: false regardless of frontmatter.
 * Retries on timeout, 429, and 5xx with exponential backoff.
 * Never retries non-rate-limited 4xx.
 * Never exposes API key in responses or logs.
 */
async function createDraft(
  request: DraftCreateRequest,
  apiKey: string,
  baseUrl: string,
  retryConfig: RetryConfig
): Promise<DraftCreateResponse>;
```

**Critical draft invariant:** `bodyMarkdown` is the Markdown body **without local frontmatter**. Supported metadata is copied into JSON fields and `published: false` is added by the API client. The raw file is never sent because Forem gives frontmatter precedence over equivalent JSON fields; sending local `published: true` would otherwise risk publishing. Unknown/local-only fields (`id`, `devto_id`, `date`) are not sent.

The client uses native `fetch` with an `AbortController`, `redirect: "manual"` (preventing the custom API-key header from being forwarded), a bounded response body, and Zod validation of the 201 response. The default base URL is HTTPS. An HTTP override is accepted only for loopback test hosts; other configured API base URLs must use HTTPS.

For the challenge demonstration, `DEVTO_API_BASE_URL` is left at its production default (`https://dev.to/api`) and `DEVTO_API_KEY` is supplied only through the MCP server environment. The returned `id`, `title`, `url`, and `path` come exclusively from the validated 201 Forem response. The tool never synthesizes a success identifier or URL.

The live tool sequence is:

1. Resolve and read the requested local article.
2. Run the same offline validation pipeline used by `validate_article`.
3. Stop without network access if any blocking Diagnostic exists.
4. Strip frontmatter, map validated metadata, and force `published: false`.
5. POST to `{devtoApiBaseUrl}/articles`.
6. Validate the live response and return the unpublished draft details as structured MCP output.
7. Leave the local file unchanged.

### 10. MCP Tool Declarations

```typescript
// Tool annotations per MCP protocol
const TOOL_ANNOTATIONS = {
  validate_article: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  validate_articles: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  validate_changed_articles: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  fix_article: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  create_devto_draft: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
} as const;
```

### 11. Server Entry Point (Pseudocode)

```typescript
// src/index.ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const config = loadConfig(process.env, process.cwd());
const server = new McpServer({
  name: "devto-article-mcp",
  version: "1.0.0",
});

// Raw Zod shapes are defined once and reused for SDK output validation.
// Handlers return both JSON text (for older clients) and structuredContent.
server.registerTool(
  "validate_article",
  {
    title: "Validate Dev.to Article",
    description: "Validate a single local Dev.to article file",
    inputSchema: {
      file: z.string().min(1).describe("Workspace-relative article path"),
    },
    outputSchema: VALIDATION_RESULT_SHAPE,
    annotations: TOOL_ANNOTATIONS.validate_article,
  },
  async ({ file }) => toToolResult(await validateOne(file, config))
);

server.registerTool(
  "validate_articles",
  {
    title: "Validate Dev.to Articles",
    description: "Recursively validate local articles",
    inputSchema: {
      directory: z.string().min(1).optional(),
    },
    outputSchema: VALIDATION_RESULT_SHAPE,
    annotations: TOOL_ANNOTATIONS.validate_articles,
  },
  async ({ directory }) => { /* handler */ }
);

server.registerTool(
  "validate_changed_articles",
  {
    title: "Validate Changed Dev.to Articles",
    description: "Validate staged, unstaged, untracked, or base-relative articles",
    inputSchema: { base: z.string().min(1).optional() },
    outputSchema: VALIDATION_RESULT_SHAPE,
    annotations: TOOL_ANNOTATIONS.validate_changed_articles,
  },
  async ({ base }) => { /* handler */ }
);

server.registerTool(
  "fix_article",
  {
    title: "Fix Dev.to Article",
    description: "Preview or apply confirmed fixes to one local article",
    inputSchema: {
      file: z.string().min(1),
      mode: z.enum(["preview", "apply"]).default("preview"),
      contentHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      previewHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      decisions: z.record(
        z.string(),
        z.object({ accept: z.boolean(), replacement: z.string().optional() })
      ).optional(),
    },
    outputSchema: FIX_RESULT_SHAPE,
    annotations: TOOL_ANNOTATIONS.fix_article,
  },
  async (args) => { /* validate apply preconditions, then preview/apply */ }
);

server.registerTool(
  "create_devto_draft",
  {
    title: "Create Dev.to Draft",
    description: "Create an unpublished draft from a validated local article",
    inputSchema: { file: z.string().min(1) },
    outputSchema: DRAFT_RESULT_SHAPE,
    annotations: TOOL_ANNOTATIONS.create_devto_draft,
  },
  async ({ file }) => { /* handler */ }
);

// Connect transport
const transport = new StdioServerTransport();
await server.connect(transport);
```

Each `*_SHAPE` constant is the `.shape` of a strict Zod object schema that mirrors the corresponding `ToolEnvelope<T>`. Domain values are parsed through the full strict schema before being returned; the raw shape is supplied to the stable SDK's `outputSchema`.

`toToolResult` returns:

```typescript
{
  content: [{ type: "text", text: JSON.stringify(output) }],
  structuredContent: output,
  isError: false
}
```

Validation findings, including status `fail`, are successful tool executions (`isError: false`). A top-level invalid argument or Operational Error returns an error envelope in `structuredContent`, the same JSON in `content`, and `isError: true`. Because the stable 1.x SDK advertises object-shaped output schemas, each tool uses an envelope schema with `ok`, optional `data`, and optional `error`; the response mapper enforces the conditional invariant that exactly one of `data` or `error` is present. This keeps every response machine-readable and SDK-validated.

## Data Models

### Article Frontmatter Schema

| Field | Type | Required | Constraints |
| ------- | ------ | ---------- | ------------- |
| `title` | string | yes | 1–128 characters |
| `published` | boolean | no | Must be boolean if present |
| `tags` | string[] or string | yes | 1–4 tags, each alphanumeric, ≤30 chars, no duplicates (case-insensitive) |
| `canonical_url` | string | no | Absolute http/https URL, no spaces |
| `cover_image` | string | no | Absolute http/https URL |
| `series` | string | no | Must be string if present |
| `description` | string | no | Must be string if present |
| `date` | string | no | Recognized but not validated beyond type |
| `id` | number | no | Type-checked, not used for remote updates |
| `devto_id` | number | no | Type-checked, not used for remote updates |

Scalar tag strings are split on commas without dropping empty entries, then each entry is trimmed for validation. This preserves trailing/adjacent commas so `tags.empty` can report them. YAML sequences must contain scalar strings; other tag value types produce `tags.invalid_type`.

### Rule Catalog

| Rule ID | Severity | Trigger |
| --------- | ---------- | --------- |
| `frontmatter.missing` | error | No `---` block at file start |
| `frontmatter.invalid_yaml` | error | YAML parse failure |
| `frontmatter.unknown_key` | warning | Key not in recognized set |
| `title.missing` | error | `title` absent or empty |
| `title.invalid_type` | error | `title` present but not a string |
| `title.too_long` | error | `title` > 128 chars |
| `published.invalid_type` | error | `published` not boolean |
| `canonical_url.invalid` | error | Not absolute http(s) URL, or contains whitespace |
| `cover_image.not_absolute` | error | Not absolute http(s) URL |
| `tags.missing` | error | `tags` field absent |
| `tags.too_many` | error | More than 4 tags |
| `tags.alphanumeric` | error | Tag contains non-alphanumeric chars |
| `tags.empty` | error | Tag blank after trim |
| `tags.duplicate` | error | Duplicate after case-insensitive compare |
| `tags.too_long` | error | Tag > 30 characters |
| `tags.invalid_type` | error | `tags` is neither a supported scalar string nor string sequence |
| `body.empty` | error | No body content |
| `body.too_short` | warning | Body < 50 non-whitespace chars |
| `image.not_absolute` | error | Inline image with relative URL |
| `image.missing_alt` | warning | Image missing alt text |
| `heading.h1_in_body` | warning | H1 heading in body |
| `liquid.detected` | info/warning | Liquid tag found / unclosed block |
| `series.invalid_type` | error | `series` not a string |
| `description.invalid_type` | error | `description` not a string |
| `date.invalid_type` | error | `date` not a string |
| `id.invalid_type` | error | `id` not an integer |
| `devto_id.invalid_type` | error | `devto_id` not an integer |

### Validation Result JSON Structure

```json
{
  "ok": true,
  "data": {
    "status": "pass | warning | fail",
    "filesScanned": 1,
    "errorCount": 0,
    "warningCount": 2,
    "infoCount": 0,
    "results": [
      {
        "file": "articles/my-post.md",
        "diagnostics": [
          {
            "severity": "warning",
            "file": "articles/my-post.md",
            "line": 5,
            "column": 1,
            "rule": "heading.h1_in_body",
            "message": "Body contains a level-1 heading; Dev.to uses the title as H1",
            "fixHint": "Change '# Heading' to '## Heading'",
            "autoFixable": false
          }
        ]
      }
    ],
    "operationalErrors": []
  }
}
```

### Operational Error Structure

```json
{
  "ok": false,
  "error": {
    "code": "FILE_NOT_FOUND",
    "message": "Human-readable description of the failure",
    "details": { "path": "articles/missing.md" }
  }
}
```

### Forem API Create Article Request

The `create_devto_draft` tool constructs this payload for `POST {devtoApiBaseUrl}/articles` (default `https://dev.to/api/articles`):

```json
{
  "article": {
    "title": "My Article Title",
    "body_markdown": "Markdown body only; local frontmatter removed",
    "published": false,
    "tags": "typescript, mcp, devto",
    "series": "optional-series-name",
    "main_image": "https://example.com/cover.png",
    "canonical_url": "https://myblog.com/original-post",
    "description": "Short summary"
  }
}
```

**Headers:** `api-key: <DEVTO_API_KEY>`, `Content-Type: application/json`, `Accept: application/json`

**Response (201):** Returns `id` (number), `title` (string), `url` (string), `path` (string), and full article object.

Removing frontmatter from `body_markdown` is mandatory. Forem frontmatter takes precedence over JSON fields, so the local raw file must not be sent to this endpoint.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Validation Result Schema Completeness

*For any* article file (valid or invalid) passed to any validation tool, the successful tool envelope SHALL contain `ok: true` and `data` with all required fields: `status` (one of pass/warning/fail), `filesScanned` (non-negative integer), `errorCount`, `warningCount`, `infoCount`, and a `results` array where every diagnostic includes `severity`, `file` (normalized repo-relative path), `rule` (stable identifier), and `message` (non-empty string).

Validates: Requirements 3.3, 13.1, 13.2, 12.8.

### Property 2: Deterministic Diagnostic Ordering

*For any* article file or batch of files, running validation twice on identical content SHALL produce identical diagnostic arrays, sorted by (file path ascending, line ascending, column ascending with nulls last, rule identifier ascending).

Validates: Requirements 3.4 and 13.5.

### Property 3: Read-Only File Invariant

*For any* file passed to `validate_article`, `validate_articles`, `validate_changed_articles`, `fix_article` in preview mode (apply=false), or `create_devto_draft`, the file's content on disk SHALL be byte-for-byte identical before and after the tool invocation.

Validates: Requirements 3.5, 10.1, 11.8.

### Property 4: Path Safety Rejection

*For any* user-supplied path that resolves outside the workspace root — whether via absolute path not under root, `..` traversal, or symbolic link escape — the system SHALL return an Operational_Error and SHALL NOT read or write the target's file content. Metadata resolution needed to establish containment is permitted.

Validates: Requirements 3.6, 4.7.

### Property 5: Batch Isolation

*For any* batch of N article files where K files (0 ≤ K ≤ N) are malformed (unreadable, invalid UTF-8, etc.), the remaining N-K valid files SHALL each appear in the validation results with their full diagnostics.

Validates: Requirements 4.3, 13.6.

### Property 6: Frontmatter Boundary Integrity

*For any* article file containing valid frontmatter followed by body content that includes `---` on its own line, the parser SHALL correctly identify only the first delimited block as frontmatter and SHALL NOT interpret body content as part of the frontmatter.

Validates: Requirement 6.10.

### Property 7: Title Validation Boundary

*For any* title string, the `title.missing` rule SHALL fire if and only if the title is absent or empty (zero-length after trim), and the `title.too_long` rule SHALL fire if and only if the title length exceeds 128 characters. Titles between 1 and 128 characters inclusive SHALL trigger neither rule.

Validates: Requirements 6.3, 6.4.

### Property 8: Tag Count and Length Boundary

*For any* tag list, `tags.too_many` SHALL fire if and only if the list contains more than 4 tags, and for any individual tag, `tags.too_long` SHALL fire if and only if the tag exceeds 30 characters. Exactly 4 tags of ≤30 characters SHALL trigger neither rule.

Validates: Requirements 7.2, 7.6.

### Property 9: Tag Format Validation

*For any* tag string that is non-empty after trim, `tags.alphanumeric` SHALL fire if and only if the tag contains characters outside `[a-zA-Z0-9]`. *For any* whitespace-only or empty tag entry, only `tags.empty` SHALL fire. *For any* tag list containing two or more entries that are equal under case-insensitive comparison, `tags.duplicate` SHALL fire. *For any* set of tags expressed as YAML sequence, YAML flow array, single-quoted scalar, double-quoted scalar, or comma-separated scalar, parsing SHALL produce the same logical list of tag strings, and Diagnostics SHALL preserve original casing.

Validates: Requirements 7.3, 7.4, 7.5, 7.7, and 7.8.

### Property 10: URL Absoluteness Validation

*For any* URL string appearing in `canonical_url`, `cover_image`, or inline Markdown image `src`, the corresponding rule (`canonical_url.invalid`, `cover_image.not_absolute`, `image.not_absolute`) SHALL fire if and only if the string is NOT an absolute URL with scheme `http` or `https`. For `canonical_url`, whitespace anywhere in the value also fires `canonical_url.invalid`. Valid absolute http(s) URLs without disallowed whitespace SHALL NOT trigger these rules.

Validates: Requirements 6.6, 6.7, and 8.2.

### Property 2b: Batch File Discovery Order

*For any* batch directory scan, discovered `*.md` paths SHALL be sorted lexicographically by normalized repo-relative path before validation begins, and recursive discovery SHALL include nested directories.

Validates: Requirements 4.1 and 4.6.

### Property 11: Recognized Key Acceptance

*For any* frontmatter containing only keys from the recognized set (`title`, `published`, `tags`, `canonical_url`, `cover_image`, `series`, `description`, `date`, `id`, `devto_id`), the `frontmatter.unknown_key` rule SHALL NOT fire. *For any* key not in this set, the rule SHALL fire.

Validates: Requirements 6.8, 6.12.

### Property 12: Fixer Preservation Invariant

*For any* article where `fix_article` applies changes, the Markdown body SHALL be byte-for-byte identical, and untargeted frontmatter keys SHALL preserve their values, order, and associated comments. Formatting is not required to remain byte-identical outside the body.

Validates: Requirement 10.4.

### Property 13: Fixer Staleness Rejection

*For any* article where the file content has been modified between the preview response and the apply request (detected via content hash mismatch), the fixer SHALL refuse the apply operation with an error and SHALL NOT modify the file.

Validates: Requirement 10.6.

### Property 14: Draft Always Sets Published False

*For any* article regardless of its frontmatter `published` field value (true, false, or absent), the `create_devto_draft` tool SHALL send `published: false` in the API request body.

Validates: Requirement 11.2.

### Property 15: API Key Never Appears in Output

*For any* configured `DEVTO_API_KEY` value, that exact string SHALL NOT appear in any tool response content, diagnostic message, fix hint, error message, or log output written to stderr.

Validates: Requirement 11.3.

### Property 16: Pre-flight Validation Blocks Draft on Errors

*For any* article that produces one or more diagnostics with severity `error`, `create_devto_draft` SHALL refuse to make a network request and SHALL return a structured error indicating blocking validation failures exist.

Validates: Requirement 11.5.

### Property 17: No Automatic Retry on Non-Rate-Limited 4xx

*For any* HTTP response with status code 400, 401, 403, 404, or 422 (non-rate-limited 4xx), the Forem API client SHALL NOT retry the request and SHALL immediately return the error.

Validates: Requirement 11.10.

### Property 18: Draft Body Cannot Override Publication State

*For any* article whose local frontmatter contains `published: true`, false, or no `published` key, the outgoing `body_markdown` SHALL contain no frontmatter block and the JSON payload SHALL contain `published: false`.

Validates: Requirements 11.2 and 11.6.

### Property 19: Atomic Fix Failure

*For any* failure before the final rename, the original file SHALL remain byte-for-byte unchanged and no temporary file SHALL remain after cleanup. After a successful rename, the target SHALL contain the complete fixed content rather than a partial write.

Validates: Requirement 10.5.

### Property 20: Changed-File Set Correctness

*For any* Git workspace state, changed-file validation SHALL include staged, unstaged, untracked, and qualifying renamed Markdown destinations under Articles_Root; SHALL exclude deleted, non-Markdown, and out-of-root paths; and SHALL return each included path exactly once in lexical order.

Validates: Requirements 5.1–5.4.

## Error Handling

### Error Categories

The system distinguishes two failure classes:

1. **Validation Diagnostics** — Issues found in article content (missing title, invalid tags). These are expected output of successful validation runs and are returned in the `diagnostics` array.
2. **Operational Errors** — Failures preventing an operation from completing (file not found, path escape, network failure). These are returned in the `operationalErrors` array, separate from diagnostics.

### Operational Error Codes

| Code | Trigger | User Guidance |
| ------ | --------- | --------------- |
| `FILE_NOT_FOUND` | Requested file does not exist | Verify file path |
| `FILE_UNREADABLE` | Permission denied or I/O error | Check file permissions |
| `FILE_TOO_LARGE` | File exceeds 1 MiB limit | Split content |
| `INVALID_ENCODING` | File is not valid UTF-8 | Fix file encoding |
| `PATH_ESCAPE` | Path resolves outside workspace root | Use relative paths within workspace |
| `DIR_NOT_FOUND` | Requested directory does not exist | Verify directory path |
| `GIT_UNAVAILABLE` | Git binary not found or not a repo | Initialize git or install git |
| `GIT_INVALID_REF` | Base reference cannot be resolved | Use valid branch/tag/commit |
| `API_KEY_MISSING` | `create_devto_draft` invoked without key | Set `DEVTO_API_KEY` env var |
| `API_ERROR` | Forem API returned HTTP error | Check API status, fix article; `details.httpStatus` and `details.apiMessage` are present when available |
| `API_TIMEOUT` | All retries exhausted | Retry later |
| `VALIDATION_BLOCKED` | Article has blocking errors preventing draft | Fix validation errors first |
| `STALE_PREVIEW` | File changed between preview and apply | Run fix_article again for fresh preview |
| `PREVIEW_MISMATCH` | Proposed plan no longer matches preview hash | Request a new preview |
| `INVALID_ARGUMENT` | Tool input fails a conditional requirement | Correct the tool arguments |
| `NOT_A_FILE` | Target exists but is not a regular file | Select a Markdown file |
| `CONFIG_INVALID` | Startup configuration is malformed or unsafe | Correct environment configuration |
| `API_RESPONSE_INVALID` | API success response does not match expected schema | Retry or inspect API compatibility |
| `INTERNAL_ERROR` | Unexpected implementation failure | Inspect redacted stderr logs |

### Error Handling Strategy

- **Fail fast on path safety** — Path resolution is the first operation. Unsafe paths are rejected before any file I/O.
- **Graceful batch degradation** — In batch mode, individual file operational errors are captured per-file without aborting remaining validations.
- **Structured errors only** — All errors are machine-parseable objects with `code` and `message`, never free-text prose.
- **No secrets in errors** — API key values never appear in any error message, log, or response field.
- **Process stability** — Tool handlers catch all exceptions and never crash the server process. Unexpected errors are logged to stderr and returned as generic operational errors.

### Retry Strategy (Forem API)

```text
Attempt 1: immediate request
Attempt 2: wait min(1000ms × 1, 30000ms), unless Retry-After requests longer
Attempt 3: wait min(1000ms × 2, 30000ms), unless Retry-After requests longer
Attempt 4: wait min(1000ms × 4, 30000ms), unless Retry-After requests longer
After attempt 4 fails: return API_TIMEOUT or API_ERROR
```

`maxRetries: 3` means three retries after the initial request (four total attempts). `Retry-After` supports delta-seconds and HTTP-date forms and is capped at a documented maximum delay of 30 seconds. Fetch uses an `AbortController` timeout per attempt. Sleep and fetch functions are dependency-injected in tests.

**Retryable:** HTTP 429, 5xx (500-599), request timeouts, connection errors.
**Non-retryable:** all other 4xx responses — fail immediately.

### Logging

- All log output goes to **stderr** exclusively. Stdout is reserved for MCP JSON-RPC protocol messages.
- Log levels: `debug` < `info` < `warn` < `error`. Default: `info`. Configurable via `LOG_LEVEL`.
- API keys are **never** logged. Debug messages reference `[REDACTED]` for key presence.
- Structured JSON format: `{"ts":"...","level":"info","component":"validator","msg":"..."}`.

## Testing Strategy

### Framework and Tooling

| Tool | Purpose |
| ------ | --------- |
| **Vitest** | Test runner, assertions, mocking |
| **fast-check** | Property-based testing (100+ iterations per property) |
| **msw** (Mock Service Worker) | HTTP mocking for Forem API integration tests |
| **tmp-promise** | Temporary directories for isolated filesystem tests |

### Dual Testing Approach

**Unit tests** verify specific examples, edge cases, and integration points:

- One positive case (rule does not fire) and one negative case (rule fires) per rule
- Boundary conditions (128 chars, 4 tags, 30-char tags)
- All tag format variants (YAML sequence, flow array, quoted, comma-separated)
- Error conditions (missing file, invalid UTF-8, path escape, oversized file)
- Fixture-driven tests with `expected-results.json` assertion baselines
- Draft safety cases: local `published: true`, redirect refusal, invalid/oversized API response, missing key, and blocking Diagnostics
- Retry cases use fake timers/injected sleep and assert exact attempts, `Retry-After` parsing, and no retry for non-429 4xx
- MCP integration uses the official SDK client/transport and a spawned stdio smoke test to detect accidental stdout logging

**Property-based tests** verify universal invariants across many random inputs:

- Minimum 100 iterations per property test
- Custom arbitraries for article content, tag lists, paths, URLs
- Each test tagged: `Feature: devto-article-mcp, Property {N}: {title}`
- One `fc.assert(fc.property(...))` call per correctness property

### Test Structure

```text
tests/
├── unit/
│   ├── config.test.ts
│   ├── path-resolver.test.ts
│   ├── file-reader.test.ts
│   ├── frontmatter-parser.test.ts
│   ├── markdown-parser.test.ts
│   ├── rules/
│   │   ├── frontmatter.test.ts
│   │   ├── title.test.ts
│   │   ├── tags.test.ts
│   │   ├── body.test.ts
│   │   └── liquid.test.ts
│   ├── fixer.test.ts
│   ├── git-adapter.test.ts
│   ├── draft-request-builder.test.ts
│   └── forem-client.test.ts
├── property/
│   ├── result-schema.prop.test.ts        # Property 1
│   ├── deterministic-order.prop.test.ts  # Property 2
│   ├── read-only.prop.test.ts            # Property 3
│   ├── path-safety.prop.test.ts          # Property 4
│   ├── batch-isolation.prop.test.ts      # Property 5
│   ├── frontmatter-boundary.prop.test.ts # Property 6
│   ├── title-boundary.prop.test.ts       # Property 7
│   ├── tag-boundary.prop.test.ts         # Property 8
│   ├── tag-format.prop.test.ts           # Property 9
│   ├── url-absolute.prop.test.ts         # Property 10
│   ├── recognized-keys.prop.test.ts      # Property 11
│   ├── fixer-preserve.prop.test.ts       # Property 12
│   ├── fixer-stale.prop.test.ts          # Property 13
│   ├── draft-published.prop.test.ts      # Property 14
│   ├── api-key-hidden.prop.test.ts       # Property 15
│   ├── draft-blocked.prop.test.ts        # Property 16
│   ├── no-retry-4xx.prop.test.ts         # Property 17
│   ├── draft-no-frontmatter.prop.test.ts # Property 18
│   ├── atomic-failure.prop.test.ts        # Property 19
│   └── changed-set.prop.test.ts           # Property 20
├── integration/
│   ├── mcp-server.test.ts
│   ├── tool-annotations.test.ts
│   ├── git-changed-files.test.ts
│   └── forem-api-mock.test.ts
└── fixtures/
    ├── valid-article.md
    ├── missing-frontmatter.md
    ├── invalid-yaml.md
    ├── non-mapping-frontmatter.md
    ├── invalid-field-types.md
    ├── missing-title.md
    ├── missing-tags.md
    ├── invalid-tag-chars.md
    ├── too-many-tags.md
    ├── empty-tags.md
    ├── duplicate-tags.md
    ├── yaml-sequence-tags.md
    ├── yaml-flow-tags.md
    ├── single-quoted-tags.md
    ├── double-quoted-tags.md
    ├── comma-separated-tags.md
    ├── tag-boundary-30.md
    ├── tag-boundary-31.md
    ├── four-tags.md
    ├── five-tags.md
    ├── missing-closing-delimiter.md
    ├── delimiter-not-at-start.md
    ├── body-frontmatter-lookalike.md
    ├── relative-cover-image.md
    ├── relative-inline-images.md
    ├── nested/deep-article.md
    ├── empty-body.md
    ├── multiple-issues.md
    └── expected-results.json
```

### Coverage Requirements

- **Minimum threshold:** 90% line coverage for `src/` (Validator and Fixer components)
- **100% branch coverage** for `path-resolver.ts` (security-critical)
- **100% rule coverage:** Every rule in the catalog has positive + negative test
- **Enforced in CI:** Build fails if coverage drops below threshold

### Test Execution

| Command | Purpose |
| --------- | --------- |
| `npm test` | Run full test suite (Vitest, run mode) |
| `npm run test:coverage` | Run with v8 coverage report |
| `npm run test:property` | Run property tests only |

- **Fully offline:** No network access or `DEVTO_API_KEY` required for default test run
- **Reproducible:** CI uses a recorded fast-check seed; failures always log seed and shrink path for local replay
- **Time budget:** < 30 seconds for complete suite
- **CI integration:** GitHub Actions runs on push and PR; build fails on any test failure
- **Coverage output:** `lcov` format in `coverage/` directory for CI consumption
- **Machine-readable results:** Vitest JUnit/JSON reporter artifacts for CI consumption

### Live Integration Verification

The default automated suite remains offline and mocks Forem. A separate, explicit manual smoke command (for example, `npm run smoke:live-draft -- articles/demo.md`) requires `DEVTO_API_KEY`, targets the production Forem endpoint by default, creates one unpublished draft, and prints only the returned draft ID/URL. It is never run automatically in CI because it has a real remote side effect.

Before recording the final demo:

1. Run the complete offline test suite.
2. Prepare a dedicated demo article containing known, safe-to-show validation errors.
3. Confirm screen capture does not reveal environment variables or account-private data.
4. Invoke the real draft tool from Kiro, not directly from a standalone script.
5. Verify the returned draft exists in Dev.to and remains unpublished.

## Demo Video Design

Target duration is 30–60 seconds (hard maximum 3 minutes). The video is evidence of the real integration, so its central beat is the live Dev.to draft—not only local diagnostics.

| Time | Beat | Required evidence |
| ---- | ---- | ----------------- |
| 0–5s | Problem/title | Local article fails late in CI; custom MCP moves feedback into Kiro |
| 5–15s | Validate | Kiro invokes `validate_article`; path/line/rule Diagnostics are visible |
| 15–25s | Fix | Kiro previews an invalid-tag replacement, explicitly confirms it, and revalidates successfully |
| 25–45s | External connection | Kiro invokes `create_devto_draft`; MCP calls the live Forem API |
| 45–55s | Final output | Returned draft ID/URL and real unpublished Dev.to draft are shown |
| 55–60s | Close | Public repository + “Built with Kiro” |

Demo constraints:

- Use the production Forem endpoint and a real API key supplied through environment configuration.
- Never display the key, `.env` contents, authorization headers, or unrelated account details.
- Do not use MSW, fixtures pretending to be API responses, hardcoded IDs, or a mocked success screen.
- Keep the article unpublished throughout the recording.
- Show Kiro initiating the MCP tool calls so the integration—not a direct CLI—is demonstrated.
- Include the video link in the public README.

## Requirements Traceability

| Requirement | Design coverage |
| ------------- | ----------------- |
| 1. Technology Platform | Runtime and Dependency Policy; official SDK entry point |
| 2. Startup Without API Key | Configuration Manager; draft handler missing-key error |
| 3. Single Validation | Bounded File Reader; Validation Pipeline |
| 4. Batch Validation | Validation Pipeline; deterministic collector; batch isolation |
| 5. Changed Files | Git Integration; Property 20 |
| 6. Frontmatter Rules | Frontmatter Parser; Rule Catalog; Properties 6, 7, 10, 11 |
| 7. Tag Rules | Tag normalization; Rule Catalog; Properties 8 and 9 |
| 8. Body and Assets | Markdown AST Parser; body/image/heading rules |
| 9. Liquid Detection | Markdown text-node scanning; Phase 2 rule tests |
| 10. Safe Fixing | Fix Planner; dual hashes; atomic writer; Properties 12, 13, 19 |
| 11. Live Draft Creation | Draft Request Builder; API client; Properties 14–18; live smoke flow |
| 12. MCP Protocol | Tool annotations; `registerTool`; structured responses |
| 13. Result Contract | Result models; output schemas; Properties 1 and 2 |
| 14. Test Fixtures | Fixture tree and expected-results baseline |
| 15. Automated Coverage | Unit/property/integration strategy |
| 16. Automated Execution | npm commands, offline CI, thresholds, time budget |
| 17. Scope Boundaries | Five-tool surface; Phase 2 isolation; no CRUD/search tools |
| 18. Challenge Submission | Challenge Alignment; Live Integration Verification; Demo Video Design |

## Out of Scope

- Remote browse, search, comments, reactions, reading list, organization, delete, update, or publish tools
- Wrapping an external Dev.to CLI
- Replacing the repository push-time validation/publishing workflow
- HTML `<img>` validation and cross-post Liquid stripping (deferred)
- Confirmed live publish and remote article ID sync (deferred)
