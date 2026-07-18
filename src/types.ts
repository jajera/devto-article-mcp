import type { Document } from "yaml";
import type { Root } from "mdast";

export type Severity = "error" | "warning" | "info";
export type OverallStatus = "pass" | "warning" | "fail";

export interface ServerConfig {
  articlesRoot: string;
  workspaceRoot: string;
  devtoApiKey: string | null;
  devtoApiBaseUrl: string;
  logLevel: "debug" | "info" | "warn" | "error";
  maxFileSizeBytes: number;
  phase2Liquid: boolean;
}

export interface Diagnostic {
  file: string;
  line: number;
  column?: number;
  rule: string;
  severity: Severity;
  message: string;
  fixHint?: string;
  autoFixable?: boolean;
}

export interface OperationalError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export interface FileResult {
  file: string;
  diagnostics: Diagnostic[];
}

export interface ValidationResult {
  status: OverallStatus;
  filesScanned: number;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  results: FileResult[];
  operationalErrors: OperationalError[];
}

export type ToolEnvelope<T> =
  | { ok: true; data: T }
  | { ok: false; error: OperationalError };

export interface ArticleSource {
  absolutePath: string;
  relativePath: string;
  content: string;
  bytes: Uint8Array;
  mode: number;
}

export interface ParsedArticle {
  frontmatter: Record<string, unknown>;
  frontmatterDocument: Document.Parsed;
  frontmatterRange: { startLine: number; endLine: number };
  body: string;
  bodyStartLine: number;
  markdownAst: Root;
}

export interface ParseError {
  message: string;
  line?: number;
  column?: number;
}

export type ParseResult =
  | { kind: "parsed"; article: ParsedArticle }
  | { kind: "missing_frontmatter"; body: string; bodyStartLine: number; markdownAst: Root }
  | { kind: "invalid_frontmatter"; error: ParseError; body: string; bodyStartLine: number; markdownAst: Root };

export interface RuleContext {
  filePath: string;
  parseResult: ParseResult;
  rawContent: string;
}

export type Rule = (ctx: RuleContext) => Diagnostic[];

export interface FixChange {
  id: string;
  field: string;
  before: unknown;
  after: unknown;
  safe: boolean;
  description: string;
}

export interface FixPreviewResult {
  file: string;
  changes: FixChange[];
  hasUnsafeChanges: boolean;
  contentHash: string;
  previewHash: string;
}

export interface FixApplyResult {
  file: string;
  applied: FixChange[];
  postFixDiagnostics: Diagnostic[];
}

export interface ChangedFile {
  path: string;
  status: "added" | "modified" | "untracked";
}

export interface DraftCreateRequest {
  title: string;
  bodyMarkdown: string;
  tags?: string;
  series?: string;
  mainImage?: string;
  canonicalUrl?: string;
  description?: string;
}

export interface DraftCreateResponse {
  id: number;
  title: string;
  url: string;
  path: string;
}

export interface RetryConfig {
  maxRetries: number;
  initialDelayMs: number;
  maxDelayMs: number;
  backoffFactor: number;
  timeoutMs?: number;
  maxResponseBytes?: number;
}

export type FixDecisions = Record<string, { accept: boolean; replacement?: string }>;

export function toOperationalError(error: unknown): OperationalError {
  if (error instanceof AppError) {
    return { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) };
  }
  return { code: "INTERNAL_ERROR", message: "An unexpected internal error occurred" };
}
