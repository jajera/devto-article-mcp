import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseArticle } from "../../src/frontmatter-parser.js";
import { runRules } from "../../src/rule-engine.js";

const fixtureRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
const expected = JSON.parse(await readFile(join(fixtureRoot, "expected-results.json"), "utf8")) as Record<string, string[]>;

describe("fixture diagnostic baseline", () => {
  for (const [file, expectedRules] of Object.entries(expected)) {
    it(file, async () => {
      const content = await readFile(join(fixtureRoot, file), "utf8");
      const diagnostics = runRules({ filePath: `tests/fixtures/${file}`, parseResult: parseArticle(content), rawContent: content });
      const actual = diagnostics.map((item) => item.rule);
      for (const rule of expectedRules) expect(actual).toContain(rule);
      if (!expectedRules.length) expect(actual).toEqual([]);
    });
  }
});
