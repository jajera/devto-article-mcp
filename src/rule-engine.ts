import type { Diagnostic, OperationalError, OverallStatus, RuleContext } from "./types.js";
import { bodyRules } from "./rules/body.js";
import { fieldRules } from "./rules/fields.js";
import { frontmatterRules } from "./rules/frontmatter.js";
import { liquidRules } from "./rules/liquid.js";
import { tagRules } from "./rules/tags.js";
import { titleRules } from "./rules/title.js";

export const RULE_CATALOG = [
  "frontmatter.missing", "frontmatter.invalid_yaml", "frontmatter.unknown_key",
  "title.missing", "title.invalid_type", "title.too_long",
  "published.invalid_type", "canonical_url.invalid", "cover_image.not_absolute",
  "tags.missing", "tags.too_many", "tags.alphanumeric", "tags.empty",
  "tags.duplicate", "tags.too_long", "tags.invalid_type",
  "body.empty", "body.too_short", "image.not_absolute", "image.missing_alt",
  "heading.h1_in_body", "series.invalid_type", "description.invalid_type",
  "date.invalid_type", "id.invalid_type", "devto_id.invalid_type",
] as const;

export function runRules(ctx: RuleContext, phase2Liquid = false): Diagnostic[] {
  const diagnostics = [
    ...frontmatterRules(ctx),
    ...titleRules(ctx),
    ...tagRules(ctx),
    ...fieldRules(ctx),
    ...bodyRules(ctx),
    ...(phase2Liquid ? liquidRules(ctx) : []),
  ];
  return sortDiagnostics(diagnostics);
}

export function sortDiagnostics(diagnostics: Diagnostic[]): Diagnostic[] {
  return [...diagnostics].sort((a, b) =>
    a.file.localeCompare(b.file)
    || a.line - b.line
    || (a.column ?? Number.POSITIVE_INFINITY) - (b.column ?? Number.POSITIVE_INFINITY)
    || a.rule.localeCompare(b.rule));
}

export function computeStatus(diagnostics: Diagnostic[], errors: OperationalError[] = []): OverallStatus {
  if (errors.length || diagnostics.some((item) => item.severity === "error")) return "fail";
  if (diagnostics.some((item) => item.severity === "warning")) return "warning";
  return "pass";
}
