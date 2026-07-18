import type { Diagnostic, ParsedArticle, RuleContext, Severity } from "../types.js";

export function parsed(ctx: RuleContext): ParsedArticle | null {
  return ctx.parseResult.kind === "parsed" ? ctx.parseResult.article : null;
}

export function diagnostic(
  ctx: RuleContext,
  rule: string,
  severity: Severity,
  message: string,
  options: Partial<Pick<Diagnostic, "line" | "column" | "fixHint" | "autoFixable">> = {},
): Diagnostic {
  return { file: ctx.filePath, line: options.line ?? 1, rule, severity, message, ...options };
}

export function absoluteHttpUrl(value: unknown, rejectWhitespace = false): boolean {
  if (typeof value !== "string" || (rejectWhitespace && /\s/.test(value))) return false;
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

export function walk(node: unknown, visit: (node: Record<string, unknown>) => void): void {
  if (!node || typeof node !== "object") return;
  const record = node as Record<string, unknown>;
  visit(record);
  const children = record.children;
  if (Array.isArray(children)) for (const child of children) walk(child, visit);
}
