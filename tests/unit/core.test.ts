import { chmod, mkdtemp, mkdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { buildDraftRequest } from "../../src/draft-builder.js";
import { readArticle } from "../../src/file-reader.js";
import { parseArticle } from "../../src/frontmatter-parser.js";
import { parseMarkdown } from "../../src/markdown-parser.js";
import { isWithinRoot, resolveSafeExistingPath, resolveSafeParent } from "../../src/path-resolver.js";
import { discoverMarkdownFiles, emptyValidationResult, validateDirectory, validateMany, validateOne } from "../../src/pipeline.js";
import { computeStatus, runRules, sortDiagnostics } from "../../src/rule-engine.js";
import { AppError, type ServerConfig } from "../../src/types.js";

const roots: string[] = [];
afterEach(async () => {
  const { rm } = await import("node:fs/promises");
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function workspace(): Promise<{ root: string; config: ServerConfig }> {
  const root = await mkdtemp(join(tmpdir(), "devto-mcp-"));
  roots.push(root);
  await mkdir(join(root, "articles"));
  return {
    root,
    config: {
      articlesRoot: "articles", workspaceRoot: root, devtoApiKey: null,
      devtoApiBaseUrl: "https://dev.to/api", logLevel: "info",
      maxFileSizeBytes: 1_048_576, phase2Liquid: false,
    },
  };
}

const valid = `---
title: A useful TypeScript article
tags: [typescript, mcp]
published: false
---
This is a sufficiently long article body with useful content for every reader.
`;

describe("configuration and path safety", () => {
  it("loads defaults and rejects unsafe configuration", async () => {
    const { root } = await workspace();
    expect(loadConfig({}, root)).toMatchObject({ articlesRoot: "articles", devtoApiKey: null });
    expect(() => loadConfig({ ARTICLES_ROOT: "/tmp" }, root)).toThrowError(AppError);
    expect(() => loadConfig({ LOG_LEVEL: "verbose" }, root)).toThrowError(/LOG_LEVEL/);
    expect(() => loadConfig({ DEVTO_API_BASE_URL: "http://example.com" }, root)).toThrowError(/HTTPS/);
    expect(() => loadConfig({ DEVTO_API_BASE_URL: "not a url" }, root)).toThrowError(AppError);
    expect(() => loadConfig({ MAX_FILE_SIZE_BYTES: "0" }, root)).toThrowError(/positive integer/);
    expect(loadConfig({ DEVTO_API_BASE_URL: "http://localhost:3000/api", PHASE2_LIQUID: "true" }, root))
      .toMatchObject({ phase2Liquid: true, devtoApiBaseUrl: "http://localhost:3000/api" });
  });

  it("rejects traversal and symlink escape", async () => {
    const { root } = await workspace();
    await expect(resolveSafeExistingPath("../outside", root)).rejects.toMatchObject({ code: "PATH_ESCAPE" });
    const outside = await mkdtemp(join(tmpdir(), "outside-"));
    roots.push(outside);
    await writeFile(join(outside, "secret.md"), "secret");
    await symlink(join(outside, "secret.md"), join(root, "articles", "escape.md"));
    await expect(resolveSafeExistingPath("articles/escape.md", root)).rejects.toMatchObject({ code: "PATH_ESCAPE" });
  });

  it("resolves valid paths and safe parents while rejecting invalid inputs", async () => {
    const { root } = await workspace();
    const file = join(root, "articles", "post.md");
    await writeFile(file, "body");
    expect(await resolveSafeExistingPath("articles/post.md", root)).toBe(file);
    expect(await resolveSafeExistingPath(file, root)).toBe(file);
    await expect(resolveSafeExistingPath("", root)).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await expect(resolveSafeExistingPath("bad\0path", root)).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await expect(resolveSafeExistingPath("articles/missing.md", root)).rejects.toMatchObject({ code: "FILE_NOT_FOUND" });
    await symlink("loop", join(root, "articles", "loop"));
    await expect(resolveSafeExistingPath("articles/loop", root)).rejects.toMatchObject({ code: "FILE_UNREADABLE" });
    expect(await resolveSafeParent("articles/new.md", root)).toMatchObject({ targetPath: join(root, "articles", "new.md") });
    await expect(resolveSafeParent("missing/new.md", root)).rejects.toMatchObject({ code: "DIR_NOT_FOUND" });
    await expect(resolveSafeParent("../new.md", root)).rejects.toMatchObject({ code: "PATH_ESCAPE" });
    await expect(resolveSafeParent("bad\0path", root)).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    const outside = await mkdtemp(join(tmpdir(), "parent-outside-"));
    roots.push(outside);
    await symlink(outside, join(root, "outside-parent"));
    await expect(resolveSafeParent("outside-parent/new.md", root)).rejects.toMatchObject({ code: "PATH_ESCAPE" });
    expect(isWithinRoot(root, root)).toBe(true);
    expect(isWithinRoot(join(root, "articles"), root)).toBe(true);
    expect(isWithinRoot(join(root, ".."), root)).toBe(false);
  });
});

describe("parsing, rules, and pipeline", () => {
  it("parses valid frontmatter and markdown", () => {
    const parsed = parseArticle(valid);
    expect(parsed.kind).toBe("parsed");
    expect(parseMarkdown("# heading").children[0]).toMatchObject({ type: "heading", depth: 1 });
  });

  it("reports missing and malformed frontmatter", () => {
    const missing = parseArticle("plain body");
    expect(runRules({ filePath: "a.md", parseResult: missing, rawContent: "plain body" }).map((d) => d.rule))
      .toContain("frontmatter.missing");
    const invalid = parseArticle("---\ntitle: [\n---\nbody");
    expect(runRules({ filePath: "b.md", parseResult: invalid, rawContent: "" }).map((d) => d.rule))
      .toContain("frontmatter.invalid_yaml");
    expect(parseArticle("---\ntitle: no close")).toMatchObject({ kind: "invalid_frontmatter" });
    expect(parseArticle("---\n- sequence\n---\nbody")).toMatchObject({ kind: "invalid_frontmatter" });
    expect(parseArticle("\uFEFF---\ntitle: Bom\ntags: [mcp]\n---\nEnough body text for a valid BOM-prefixed article.\n"))
      .toMatchObject({ kind: "parsed" });
  });

  it("finds title, tag, field, body, heading, and image diagnostics", () => {
    const content = `---
title: ${"x".repeat(129)}
tags: [good, bad-tag, GOOD, "", ${"z".repeat(31)}]
published: yes
canonical_url: relative url
cover_image: /cover.png
series: 1
unknown: value
---
# Heading
![ ](relative.png)
`;
    const parsed = parseArticle(content);
    const diagnostics = runRules({ filePath: "articles/bad.md", parseResult: parsed, rawContent: content });
    const rules = diagnostics.map((d) => d.rule);
    expect(rules).toEqual(expect.arrayContaining([
      "title.too_long", "tags.alphanumeric", "tags.duplicate", "tags.empty",
      "tags.too_long", "tags.too_many", "published.invalid_type",
      "canonical_url.invalid", "cover_image.not_absolute", "series.invalid_type",
      "frontmatter.unknown_key", "body.too_short", "heading.h1_in_body",
      "image.not_absolute", "image.missing_alt",
    ]));
  });

  it("reports invalid scalar field types and supports optional Liquid checks", () => {
    const content = `---
title: 42
tags: 12
description: false
date: 1
id: nope
devto_id: 1.5
---
This body has enough content and includes {% youtube abc %} for optional Liquid detection.
`;
    const parsed = parseArticle(content);
    const rules = runRules({ filePath: "articles/types.md", parseResult: parsed, rawContent: content }, true).map((item) => item.rule);
    expect(rules).toEqual(expect.arrayContaining([
      "title.invalid_type", "tags.invalid_type", "description.invalid_type",
      "date.invalid_type", "id.invalid_type", "devto_id.invalid_type", "liquid.detected",
    ]));
  });

  it("validates files and discovers nested markdown deterministically", async () => {
    const { root, config } = await workspace();
    await mkdir(join(root, "articles", "nested"));
    await writeFile(join(root, "articles", "b.md"), valid);
    await writeFile(join(root, "articles", "nested", "a.md"), valid);
    await writeFile(join(root, "articles", "skip.txt"), valid);
    expect(await discoverMarkdownFiles(join(root, "articles"), root)).toEqual(["articles/b.md", "articles/nested/a.md"]);
    expect((await validateOne("articles/b.md", config)).status).toBe("pass");
    expect((await validateDirectory("articles", config)).filesScanned).toBe(2);
    expect(emptyValidationResult()).toMatchObject({ status: "pass", filesScanned: 0 });
    await expect(validateDirectory("missing", config)).rejects.toMatchObject({ code: "DIR_NOT_FOUND" });
    await expect(validateDirectory("articles/b.md", config)).rejects.toMatchObject({ code: "DIR_NOT_FOUND" });
    await writeFile(join(root, "articles", "invalid.md"), Buffer.from([0xff]));
    const isolated = await validateMany(["articles/b.md", "articles/invalid.md"], config);
    expect(isolated).toMatchObject({ filesScanned: 2, status: "fail" });
    expect(isolated.operationalErrors[0]?.code).toBe("INVALID_ENCODING");
  });

  it("handles bounded UTF-8 input and result status", async () => {
    const { root } = await workspace();
    const path = join(root, "articles", "a.md");
    await writeFile(path, valid);
    expect((await readArticle(path, root, 10_000)).relativePath).toBe("articles/a.md");
    await expect(readArticle(path, root, 5)).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
    await writeFile(path, Buffer.from([0xff]));
    await expect(readArticle(path, root, 10)).rejects.toMatchObject({ code: "INVALID_ENCODING" });
    await expect(readArticle(join(root, "articles", "missing.md"), root, 10)).rejects.toMatchObject({ code: "FILE_NOT_FOUND" });
    await expect(readArticle(join(root, "articles"), root, 10)).rejects.toMatchObject({ code: "NOT_A_FILE" });
    const locked = join(root, "articles", "locked.md");
    await writeFile(locked, valid);
    await chmod(locked, 0o000);
    await expect(readArticle(locked, root, 10_000)).rejects.toMatchObject({ code: "FILE_UNREADABLE" });
    await chmod(locked, 0o600);
    expect(computeStatus([], [])).toBe("pass");
    expect(computeStatus([{ file: "a", line: 1, rule: "x", severity: "warning", message: "x" }], [])).toBe("warning");
    expect(sortDiagnostics([
      { file: "b", line: 2, rule: "z", severity: "info", message: "z" },
      { file: "a", line: 3, rule: "a", severity: "info", message: "a" },
    ])[0]?.file).toBe("a");
  });

  it("builds a frontmatter-free draft request", () => {
    const parsed = parseArticle(valid);
    if (parsed.kind !== "parsed") throw new Error("expected parsed");
    expect(buildDraftRequest(parsed.article)).toMatchObject({
      title: "A useful TypeScript article",
      tags: "typescript, mcp",
      bodyMarkdown: expect.not.stringContaining("---"),
    });
  });
});
