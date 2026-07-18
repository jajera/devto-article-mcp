import type { Diagnostic, RuleContext } from "../types.js";
import { diagnostic, parsed } from "./helpers.js";

export function normalizeTags(value: unknown): string[] | null {
  if (typeof value === "string") return value.split(",").map((tag) => tag.trim());
  if (Array.isArray(value) && value.every((tag) => typeof tag === "string")) return value.map((tag) => tag.trim());
  return null;
}

export function tagRules(ctx: RuleContext): Diagnostic[] {
  const article = parsed(ctx);
  if (!article) return [];
  const raw = article.frontmatter.tags;
  if (raw === undefined) {
    return [diagnostic(ctx, "tags.missing", "error", "Frontmatter tags are required", { autoFixable: false })];
  }
  const tags = normalizeTags(raw);
  if (!tags) return [diagnostic(ctx, "tags.invalid_type", "error", "Tags must be a string or a list of strings", { autoFixable: false })];

  const result: Diagnostic[] = [];
  tags.forEach((tag, index) => {
    if (!tag) {
      result.push(diagnostic(ctx, "tags.empty", "error", `Tag ${index + 1} is empty`, { autoFixable: true, fixHint: "Remove the empty tag" }));
    } else if (tag.length > 30) {
      result.push(diagnostic(ctx, "tags.too_long", "error", `Tag '${tag}' exceeds 30 characters`, { autoFixable: false }));
    } else if (!/^[a-zA-Z0-9]+$/.test(tag)) {
      result.push(diagnostic(ctx, "tags.alphanumeric", "error", `Tag '${tag}' must contain only letters and numbers`, {
        fixHint: "Choose an alphanumeric replacement",
        autoFixable: false,
      }));
    }
  });
  if (tags.length > 4) result.push(diagnostic(ctx, "tags.too_many", "error", "Dev.to accepts at most 4 tags", { autoFixable: false }));
  const seen = new Set<string>();
  for (const tag of tags.filter(Boolean)) {
    const folded = tag.toLowerCase();
    if (seen.has(folded)) {
      result.push(diagnostic(ctx, "tags.duplicate", "error", `Duplicate tag '${tag}'`, { autoFixable: true, fixHint: "Remove the duplicate tag" }));
      break;
    }
    seen.add(folded);
  }
  return result;
}
