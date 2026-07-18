import type { Diagnostic, RuleContext } from "../types.js";
import { diagnostic, parsed } from "./helpers.js";

export const RECOGNIZED_KEYS = new Set([
  "title", "published", "tags", "canonical_url", "cover_image",
  "series", "description", "date", "id", "devto_id",
]);

export function frontmatterRules(ctx: RuleContext): Diagnostic[] {
  if (ctx.parseResult.kind === "missing_frontmatter") {
    return [diagnostic(ctx, "frontmatter.missing", "error", "Article must begin with YAML frontmatter", {
      fixHint: "Add a YAML block delimited by --- at the start of the file",
      autoFixable: false,
    })];
  }
  if (ctx.parseResult.kind === "invalid_frontmatter") {
    const { error } = ctx.parseResult;
    return [diagnostic(ctx, "frontmatter.invalid_yaml", "error", error.message, {
      line: error.line,
      column: error.column,
      autoFixable: false,
    })];
  }
  const article = parsed(ctx);
  if (!article) return [];
  return Object.keys(article.frontmatter)
    .filter((key) => !RECOGNIZED_KEYS.has(key))
    .map((key) => diagnostic(ctx, "frontmatter.unknown_key", "warning", `Unknown frontmatter key: ${key}`, {
      fixHint: `Remove or rename '${key}' if it is accidental`,
      autoFixable: false,
    }));
}
