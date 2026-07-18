import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyFixes, createFixPreview, planFixes } from "../../src/fixer.js";
import { parseArticle } from "../../src/frontmatter-parser.js";
import { handleFixArticle } from "../../src/tools/fix-article.js";
import type { ServerConfig } from "../../src/types.js";

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

async function setup(content: string) {
  const root = await mkdtemp(join(tmpdir(), "fixer-"));
  roots.push(root);
  await mkdir(join(root, "articles"));
  await writeFile(join(root, "articles", "post.md"), content);
  const config: ServerConfig = {
    articlesRoot: "articles", workspaceRoot: root, devtoApiKey: null,
    devtoApiBaseUrl: "https://dev.to/api", logLevel: "info",
    maxFileSizeBytes: 1_048_576, phase2Liquid: false,
  };
  return { root, config, path: join(root, "articles", "post.md") };
}

const content = `---
# keep this comment
title: Fixer article
tags: [ typescript , mcp, MCP, dev-to, fifth ]
custom: preserved
---
This body must remain byte-for-byte identical after applying frontmatter fixes.
`;

describe("fixer", () => {
  it("previews an invalid tag as a minimal non-writing character removal", async () => {
    const demo = `---
title: Demo article
published: false
tags: [typescript, mcp, dev-to]
description: Keep this field unchanged.
---
This body must remain byte-for-byte identical while the tag correction is previewed.
`;
    const { config, path } = await setup(demo);
    const result = await handleFixArticle({ file: "articles/post.md", mode: "preview" }, config);
    expect(result.ok).toBe(true);
    if (!result.ok || !("changes" in result.data)) throw new Error("expected preview");
    expect(result.data.changes).toEqual([{
      id: "tags.rename.2",
      field: "tags",
      before: "dev-to",
      after: "devto",
      safe: false,
      description: "Replace 'dev-to' with the alphanumeric form 'devto'",
    }]);
    expect(await readFile(path, "utf8")).toBe(demo);
  });

  it("plans safe and ambiguous changes without writing in preview", async () => {
    const { config, path } = await setup(content);
    const result = await handleFixArticle({ file: "articles/post.md" }, config);
    expect(result.ok).toBe(true);
    expect(await readFile(path, "utf8")).toBe(content);
    if (!result.ok || !("changes" in result.data)) throw new Error("expected preview");
    expect(result.data.changes.some((change) => change.safe)).toBe(true);
    expect(result.data.hasUnsafeChanges).toBe(true);
  });

  it("applies a rename while preserving flow-array tag style", async () => {
    const demo = `---
title: Demo article
published: false
tags: [typescript, mcp, dev-to]
description: Keep this field unchanged.
---
This body must remain byte-for-byte identical after applying frontmatter fixes.
`;
    const { config, path } = await setup(demo);
    const preview = await handleFixArticle({ file: "articles/post.md", mode: "preview" }, config);
    expect(preview.ok).toBe(true);
    if (!preview.ok || !("contentHash" in preview.data)) throw new Error("expected preview");
    const rename = preview.data.changes.find((change) => change.id.startsWith("tags.rename."));
    expect(rename).toMatchObject({ before: "dev-to", after: "devto" });
    const applied = await applyFixes(
      "articles/post.md",
      preview.data.contentHash,
      preview.data.previewHash,
      { [rename!.id]: { accept: true } },
      config,
    );
    expect(applied.applied).toHaveLength(1);
    const fixed = await readFile(path, "utf8");
    expect(fixed).toMatch(/tags:\s*\[\s*typescript,\s*mcp,\s*devto\s*\]/);
    expect(fixed).not.toContain("\n  - ");
    expect(fixed).not.toContain("dev-to");
    expect(fixed.split("---\n").at(-1)).toBe(demo.split("---\n").at(-1));
  });

  it("applies confirmed changes atomically and preserves body", async () => {
    const { config, path } = await setup(content);
    const parsed = parseArticle(content);
    if (parsed.kind !== "parsed") throw new Error("expected parsed");
    const preview = createFixPreview("articles/post.md", content, parsed.article);
    const rename = preview.changes.find((change) => change.id.startsWith("tags.rename."));
    expect(rename).toMatchObject({ before: "dev-to", after: "devto", safe: false });
    const result = await applyFixes("articles/post.md", preview.contentHash, preview.previewHash, {
      "tags.limit": { accept: true },
      ...(rename ? { [rename.id]: { accept: true } } : {}),
    }, config);
    expect(result.applied.length).toBeGreaterThan(0);
    const fixed = await readFile(path, "utf8");
    expect(fixed.split("---\n").at(-1)).toBe(content.split("---\n").at(-1));
    expect(fixed).toContain("custom: preserved");
    expect(fixed).toContain("devto");
    expect(fixed).not.toContain("dev-to");
  });

  it("rejects stale previews and invalid replacements", async () => {
    const { config, path } = await setup(content);
    const parsed = parseArticle(content);
    if (parsed.kind !== "parsed") throw new Error("expected parsed");
    const preview = createFixPreview("articles/post.md", content, parsed.article);
    await writeFile(path, `${content}\nchanged`);
    await expect(applyFixes("articles/post.md", preview.contentHash, preview.previewHash, {}, config))
      .rejects.toMatchObject({ code: "STALE_PREVIEW" });
    expect(planFixes(parsed.article).length).toBeGreaterThan(0);
  });

  it("plans trim and tag-limit changes, rejects bad rename replacements, and no-ops empty applies", async () => {
    const spaced = `---
title: Spaced tags
tags: " typescript , mcp "
---
This body must remain long enough for the spaced-tag fixture to stay valid after planning.
`;
    const { config, path } = await setup(spaced);
    const parsed = parseArticle(spaced);
    if (parsed.kind !== "parsed") throw new Error("expected parsed");
    const preview = createFixPreview("articles/post.md", spaced, parsed.article);
    expect(preview.changes.map((change) => change.id)).toContain("tags.trim");

    const crowded = `---
title: Crowded tags
tags: [one, two, three, four, five]
---
This body must remain long enough for the crowded-tag fixture to stay valid after planning.
`;
    await writeFile(path, crowded);
    const crowdedParsed = parseArticle(crowded);
    if (crowdedParsed.kind !== "parsed") throw new Error("expected parsed");
    const crowdedPreview = createFixPreview("articles/post.md", crowded, crowdedParsed.article);
    expect(crowdedPreview.changes.map((change) => change.id)).toContain("tags.limit");

    const rename = crowdedPreview.changes.find((change) => change.id === "tags.limit");
    expect(rename).toBeDefined();
    await expect(applyFixes("articles/post.md", crowdedPreview.contentHash, crowdedPreview.previewHash, {
      "tags.limit": { accept: true },
    }, config)).resolves.toMatchObject({ applied: expect.arrayContaining([expect.objectContaining({ id: "tags.limit" })]) });

    const invalid = `---
title: Invalid rename
tags: [dev-to]
---
This body must remain long enough for the rename-validation fixture to stay valid.
`;
    await writeFile(path, invalid);
    const invalidParsed = parseArticle(invalid);
    if (invalidParsed.kind !== "parsed") throw new Error("expected parsed");
    const invalidPreview = createFixPreview("articles/post.md", invalid, invalidParsed.article);
    const renameId = invalidPreview.changes.find((change) => change.id.startsWith("tags.rename."))?.id;
    expect(renameId).toBeDefined();
    await expect(applyFixes("articles/post.md", invalidPreview.contentHash, invalidPreview.previewHash, {
      [renameId!]: { accept: true, replacement: "still-bad" },
    }, config)).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });

    const clean = `---
title: Already clean
tags: [mcp]
---
This body must remain long enough for the empty-change-set fixture to stay valid.
`;
    await writeFile(path, clean);
    const cleanParsed = parseArticle(clean);
    if (cleanParsed.kind !== "parsed") throw new Error("expected parsed");
    const cleanPreview = createFixPreview("articles/post.md", clean, cleanParsed.article);
    expect(cleanPreview.changes).toEqual([]);
    await expect(applyFixes("articles/post.md", cleanPreview.contentHash, cleanPreview.previewHash, {}, config))
      .resolves.toMatchObject({ applied: [] });
  });
});
