import { isMap, parseDocument } from "yaml";
import { parseMarkdown } from "./markdown-parser.js";
import type { ParseResult } from "./types.js";

export function parseArticle(input: string): ParseResult {
  const content = input.startsWith("\uFEFF") ? input.slice(1) : input;
  const lines = content.split(/\r?\n/);
  if (lines[0] !== "---") {
    return { kind: "missing_frontmatter", body: content, bodyStartLine: 1, markdownAst: parseMarkdown(content) };
  }

  const closeIndex = lines.findIndex((line, index) => index > 0 && line === "---");
  if (closeIndex < 0) {
    return {
      kind: "invalid_frontmatter",
      error: { message: "Missing closing frontmatter delimiter", line: 1, column: 1 },
      body: "",
      bodyStartLine: lines.length + 1,
      markdownAst: parseMarkdown(""),
    };
  }

  const yamlText = lines.slice(1, closeIndex).join("\n");
  const body = lines.slice(closeIndex + 1).join("\n");
  const bodyStartLine = closeIndex + 2;
  const document = parseDocument(yamlText, {
    keepSourceTokens: true,
    uniqueKeys: true,
    version: "1.2",
  });
  const firstError = document.errors[0];
  if (firstError || !isMap(document.contents)) {
    const pos = firstError?.linePos?.[0];
    return {
      kind: "invalid_frontmatter",
      error: {
        message: firstError?.message ?? "Frontmatter root must be a YAML mapping",
        ...(pos ? { line: pos.line + 1, column: pos.col } : {}),
      },
      body,
      bodyStartLine,
      markdownAst: parseMarkdown(body),
    };
  }

  let frontmatter: Record<string, unknown>;
  try {
    frontmatter = document.toJS({ maxAliasCount: 100 }) as Record<string, unknown>;
  } catch (error) {
    return {
      kind: "invalid_frontmatter",
      error: { message: error instanceof Error ? error.message : "Invalid frontmatter" },
      body,
      bodyStartLine,
      markdownAst: parseMarkdown(body),
    };
  }

  return {
    kind: "parsed",
    article: {
      frontmatter,
      frontmatterDocument: document,
      frontmatterRange: { startLine: 1, endLine: closeIndex + 1 },
      body,
      bodyStartLine,
      markdownAst: parseMarkdown(body),
    },
  };
}
