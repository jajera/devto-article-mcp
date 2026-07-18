import type { Diagnostic, RuleContext } from "../types.js";
import { diagnostic, parsed } from "./helpers.js";

export function titleRules(ctx: RuleContext): Diagnostic[] {
  const article = parsed(ctx);
  if (!article) return [];
  const title = article.frontmatter.title;
  if (title === undefined || (typeof title === "string" && title.trim() === "")) {
    return [diagnostic(ctx, "title.missing", "error", "Frontmatter title is required", {
      fixHint: "Add a non-empty title",
      autoFixable: false,
    })];
  }
  if (typeof title !== "string") {
    return [diagnostic(ctx, "title.invalid_type", "error", "Title must be a string", { autoFixable: false })];
  }
  if (title.length > 128) {
    return [diagnostic(ctx, "title.too_long", "error", "Title must be at most 128 characters", {
      fixHint: "Shorten the title to 128 characters or fewer",
      autoFixable: false,
    })];
  }
  return [];
}
