import type { Diagnostic, ParseResult, RuleContext } from "../types.js";
import { diagnostic, walk } from "./helpers.js";

function articleData(result: ParseResult) {
  return result.kind === "parsed"
    ? { ast: result.article.markdownAst, start: result.article.bodyStartLine }
    : { ast: result.markdownAst, start: result.bodyStartLine };
}

export function liquidRules(ctx: RuleContext): Diagnostic[] {
  const { ast, start } = articleData(ctx.parseResult);
  const diagnostics: Diagnostic[] = [];
  walk(ast, (node) => {
    if (node.type !== "text" || typeof node.value !== "string") return;
    const position = node.position as { start?: { line?: number } } | undefined;
    const baseLine = start + (position?.start?.line ?? 1) - 1;
    const value = node.value;
    const complete = value.matchAll(/{%\s*([a-zA-Z][\w-]*)[\s\S]*?%}/g);
    for (const match of complete) {
      const line = baseLine + value.slice(0, match.index).split("\n").length - 1;
      diagnostics.push(diagnostic(ctx, "liquid.detected", "info", `Liquid tag '${match[1]}' detected`, { line, autoFixable: false }));
    }
    const lastOpen = value.lastIndexOf("{%");
    const lastClose = value.lastIndexOf("%}");
    if (lastOpen > lastClose) {
      const line = baseLine + value.slice(0, lastOpen).split("\n").length - 1;
      diagnostics.push(diagnostic(ctx, "liquid.detected", "warning", "Unclosed Liquid tag detected", { line, autoFixable: false }));
    }
  });
  return diagnostics;
}
