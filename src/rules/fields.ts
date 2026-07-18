import type { Diagnostic, RuleContext } from "../types.js";
import { absoluteHttpUrl, diagnostic, parsed } from "./helpers.js";

export function fieldRules(ctx: RuleContext): Diagnostic[] {
  const article = parsed(ctx);
  if (!article) return [];
  const fm = article.frontmatter;
  const result: Diagnostic[] = [];
  if (fm.published !== undefined && typeof fm.published !== "boolean") {
    result.push(diagnostic(ctx, "published.invalid_type", "error", "published must be a boolean", { autoFixable: false }));
  }
  if (fm.canonical_url !== undefined && !absoluteHttpUrl(fm.canonical_url, true)) {
    result.push(diagnostic(ctx, "canonical_url.invalid", "error", "canonical_url must be an absolute HTTP(S) URL without whitespace", { autoFixable: false }));
  }
  if (fm.cover_image !== undefined && !absoluteHttpUrl(fm.cover_image)) {
    result.push(diagnostic(ctx, "cover_image.not_absolute", "error", "cover_image must be an absolute HTTP(S) URL", { autoFixable: false }));
  }
  for (const field of ["series", "description", "date"] as const) {
    if (fm[field] !== undefined && typeof fm[field] !== "string") {
      result.push(diagnostic(ctx, `${field}.invalid_type`, "error", `${field} must be a string`, { autoFixable: false }));
    }
  }
  for (const field of ["id", "devto_id"] as const) {
    if (fm[field] !== undefined && !Number.isInteger(fm[field])) {
      result.push(diagnostic(ctx, `${field}.invalid_type`, "error", `${field} must be an integer`, { autoFixable: false }));
    }
  }
  return result;
}
