import type { Diagnostic, ParseResult, RuleContext } from "../types.js";
import { absoluteHttpUrl, diagnostic, walk } from "./helpers.js";

function bodyData(result: ParseResult) {
  return result.kind === "parsed"
    ? { body: result.article.body, ast: result.article.markdownAst, start: result.article.bodyStartLine }
    : { body: result.body, ast: result.markdownAst, start: result.bodyStartLine };
}

function nodeLine(node: Record<string, unknown>, start: number): number {
  const position = node.position as { start?: { line?: number } } | undefined;
  return start + (position?.start?.line ?? 1) - 1;
}

export function bodyRules(ctx: RuleContext): Diagnostic[] {
  const { body, ast, start } = bodyData(ctx.parseResult);
  if (!body.trim()) return [diagnostic(ctx, "body.empty", "error", "Article body is empty", { line: start, autoFixable: false })];
  const result: Diagnostic[] = [];
  if (body.replace(/\s/g, "").length < 50) {
    result.push(diagnostic(ctx, "body.too_short", "warning", "Article body has fewer than 50 non-whitespace characters", { line: start, autoFixable: false }));
  }
  walk(ast, (node) => {
    if (node.type === "heading" && node.depth === 1) {
      result.push(diagnostic(ctx, "heading.h1_in_body", "warning", "Body contains a level-1 heading; Dev.to uses the title as H1", {
        line: nodeLine(node, start),
        fixHint: "Change the heading to level 2",
        autoFixable: false,
      }));
    }
    if (node.type === "image") {
      const url = node.url;
      if (!absoluteHttpUrl(url)) {
        result.push(diagnostic(ctx, "image.not_absolute", "error", "Image URL must be absolute HTTP(S)", { line: nodeLine(node, start), autoFixable: false }));
      }
      if (typeof node.alt !== "string" || !node.alt.trim()) {
        result.push(diagnostic(ctx, "image.missing_alt", "warning", "Image is missing alt text", { line: nodeLine(node, start), autoFixable: false }));
      }
    }
  });
  return result;
}
