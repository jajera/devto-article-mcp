import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseArticle } from "../../src/frontmatter-parser.js";
import { runRules, sortDiagnostics } from "../../src/rule-engine.js";

function rulesFor(content: string): string[] {
  const parsed = parseArticle(content);
  return runRules({ filePath: "articles/property.md", parseResult: parsed, rawContent: content }).map((item) => item.rule);
}

describe("rule correctness properties", () => {
  it("Feature: devto-article-mcp, Property 7: Title Validation Boundary", () => {
    fc.assert(fc.property(fc.string({ minLength: 1, maxLength: 160 }), (title) => {
      const rules = rulesFor(`---\ntitle: ${JSON.stringify(title)}\ntags: [mcp]\n---\n${"body ".repeat(20)}`);
      expect(rules.includes("title.too_long")).toBe(title.length > 128);
      expect(rules.includes("title.missing")).toBe(title.trim().length === 0);
    }), { numRuns: 100, seed: 20260718 });
  });

  it("Feature: devto-article-mcp, Property 8/9: Tag boundaries and format", () => {
    fc.assert(fc.property(fc.array(fc.string({ minLength: 1, maxLength: 35 }), { minLength: 1, maxLength: 6 }), (tags) => {
      const encoded = tags.map((tag) => JSON.stringify(tag)).join(", ");
      const rules = rulesFor(`---\ntitle: Tags\ntags: [${encoded}]\n---\n${"body ".repeat(20)}`);
      expect(rules.includes("tags.too_many")).toBe(tags.length > 4);
      expect(rules.includes("tags.too_long")).toBe(tags.some((tag) => tag.trim().length > 30));
    }), { numRuns: 100, seed: 20260718 });
  });

  it("Feature: devto-article-mcp, Property 2: Deterministic ordering", () => {
    fc.assert(fc.property(fc.shuffledSubarray([
      { file: "b", line: 2, rule: "z", severity: "info" as const, message: "z" },
      { file: "a", line: 2, rule: "a", severity: "warning" as const, message: "a" },
      { file: "a", line: 1, rule: "z", severity: "error" as const, message: "z" },
    ], { minLength: 3, maxLength: 3 }), (items) => {
      expect(sortDiagnostics(items).map((item) => `${item.file}:${item.line}:${item.rule}`))
        .toEqual(["a:1:z", "a:2:a", "b:2:z"]);
    }), { numRuns: 20, seed: 20260718 });
  });
});
