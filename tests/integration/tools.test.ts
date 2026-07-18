import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TOOL_ANNOTATIONS, createServer } from "../../src/index.js";
import { handleCreateDevtoDraft } from "../../src/tools/create-devto-draft.js";
import { handleValidateArticle } from "../../src/tools/validate-article.js";
import { handleValidateArticles } from "../../src/tools/validate-articles.js";
import type { ServerConfig } from "../../src/types.js";

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

async function setup(): Promise<ServerConfig> {
  const root = await mkdtemp(join(tmpdir(), "tools-"));
  roots.push(root);
  await mkdir(join(root, "articles"));
  await writeFile(join(root, "articles", "post.md"), `---
title: Tool integration
tags: [mcp]
---
This is a long enough article body for the integration test to pass validation.
`);
  return {
    articlesRoot: "articles", workspaceRoot: root, devtoApiKey: null,
    devtoApiBaseUrl: "https://dev.to/api", logLevel: "info",
    maxFileSizeBytes: 1_048_576, phase2Liquid: false,
  };
}

describe("tool handlers and declarations", () => {
  it("operates offline without an API key", async () => {
    const config = await setup();
    await expect(handleValidateArticle("articles/post.md", config)).resolves.toMatchObject({ ok: true });
    await expect(handleValidateArticles(undefined, config)).resolves.toMatchObject({ ok: true });
    await expect(handleCreateDevtoDraft("articles/post.md", config)).resolves.toMatchObject({
      ok: false, error: { code: "API_KEY_MISSING" },
    });
    expect(createServer(config)).toBeDefined();
  });

  it("declares exactly the five intended annotation sets", () => {
    expect(Object.keys(TOOL_ANNOTATIONS)).toEqual([
      "validate_article", "validate_articles", "validate_changed_articles", "fix_article", "create_devto_draft",
    ]);
    expect(TOOL_ANNOTATIONS.validate_article.readOnlyHint).toBe(true);
    expect(TOOL_ANNOTATIONS.fix_article.destructiveHint).toBe(true);
    expect(TOOL_ANNOTATIONS.create_devto_draft).toMatchObject({ openWorldHint: true, idempotentHint: false });
  });
});
