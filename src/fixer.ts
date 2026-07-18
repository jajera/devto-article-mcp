import { createHash, randomBytes } from "node:crypto";
import { open, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isScalar, isSeq, Scalar, YAMLSeq } from "yaml";
import { parseArticle } from "./frontmatter-parser.js";
import { resolveSafeExistingPath } from "./path-resolver.js";
import { normalizeTags } from "./rules/tags.js";
import {
  AppError,
  type Diagnostic,
  type FixApplyResult,
  type FixChange,
  type FixDecisions,
  type FixPreviewResult,
  type ParsedArticle,
  type ServerConfig,
} from "./types.js";
import { validateOne } from "./pipeline.js";

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function stableChanges(changes: FixChange[]): string {
  return JSON.stringify(changes.map(({ id, field, before, after, safe, description }) =>
    ({ id, field, before, after, safe, description })));
}

export function planFixes(article: ParsedArticle, _diagnostics: Diagnostic[] = []): FixChange[] {
  const tags = normalizeTags(article.frontmatter.tags);
  if (!tags) return [];
  const original = Array.isArray(article.frontmatter.tags)
    ? article.frontmatter.tags
    : typeof article.frontmatter.tags === "string"
      ? article.frontmatter.tags.split(",")
      : [];
  const changes: FixChange[] = [];
  const trimmed = original.map((tag) => typeof tag === "string" ? tag.trim() : tag);
  if (JSON.stringify(original) !== JSON.stringify(trimmed)) {
    changes.push({
      id: "tags.trim",
      field: "tags",
      before: original,
      after: trimmed,
      safe: true,
      description: "Trim whitespace around tags",
    });
  }
  const folded = new Set<string>();
  const deduped = tags.filter((tag) => {
    if (!tag) return false;
    const key = tag.toLowerCase();
    if (folded.has(key)) return false;
    folded.add(key);
    return true;
  });
  if (deduped.length !== tags.length) {
    changes.push({
      id: "tags.remove-empty-duplicates",
      field: "tags",
      before: tags,
      after: deduped,
      safe: true,
      description: "Remove empty and duplicate tags",
    });
  }
  deduped.forEach((tag, index) => {
    if (tag && !/^[a-zA-Z0-9]+$/.test(tag)) {
      const suggested = tag.replace(/[^a-zA-Z0-9]/g, "");
      changes.push({
        id: `tags.rename.${index}`,
        field: "tags",
        before: tag,
        after: suggested || null,
        safe: false,
        description: suggested
          ? `Replace '${tag}' with the alphanumeric form '${suggested}'`
          : `Choose an alphanumeric replacement for '${tag}'`,
      });
    }
  });
  if (deduped.length > 4) {
    changes.push({
      id: "tags.limit",
      field: "tags",
      before: deduped,
      after: deduped.slice(0, 4),
      safe: false,
      description: "Remove tags beyond Dev.to's four-tag limit",
    });
  }
  return changes;
}

export function createFixPreview(file: string, content: string, article: ParsedArticle, diagnostics: Diagnostic[] = []): FixPreviewResult {
  const changes = planFixes(article, diagnostics);
  return {
    file,
    changes,
    hasUnsafeChanges: changes.some((change) => !change.safe),
    contentHash: sha256(content),
    previewHash: sha256(stableChanges(changes)),
  };
}

function setScalarText(node: Scalar, value: string): void {
  node.value = value;
  if (typeof node.source === "string") node.source = value;
  const token = node.srcToken as { source?: string } | undefined;
  if (token && typeof token.source === "string") token.source = value;
}

function writeTags(article: ParsedArticle, tags: string[]): void {
  const node = article.frontmatterDocument.get("tags", true);
  if (isSeq(node)) {
    const flow = node.flow === true;
    if (node.items.length === tags.length) {
      tags.forEach((tag, index) => {
        const item = node.items[index];
        if (isScalar(item)) setScalarText(item, tag);
        else node.set(index, tag);
      });
      node.flow = flow;
      return;
    }
    const replacement = new YAMLSeq();
    replacement.flow = flow;
    for (const tag of tags) replacement.items.push(new Scalar(tag));
    article.frontmatterDocument.set("tags", replacement);
    return;
  }
  if (isScalar(node) && typeof node.value === "string") {
    const next = tags.join(", ");
    setScalarText(node, next);
    return;
  }
  article.frontmatterDocument.set("tags", tags);
}

function applyPlan(article: ParsedArticle, changes: FixChange[], decisions: FixDecisions): FixChange[] {
  let tags = normalizeTags(article.frontmatter.tags) ?? [];
  const applied: FixChange[] = [];
  for (const change of changes) {
    const decision = decisions[change.id];
    if (!change.safe && !decision?.accept) continue;
    if (change.id === "tags.trim") tags = tags.map((tag) => tag.trim());
    else if (change.id === "tags.remove-empty-duplicates") {
      const seen = new Set<string>();
      tags = tags.filter((tag) => tag && !seen.has(tag.toLowerCase()) && !!seen.add(tag.toLowerCase()));
    } else if (change.id === "tags.limit") tags = tags.slice(0, 4);
    else if (change.id.startsWith("tags.rename.")) {
      const index = Number(change.id.split(".").at(-1));
      const proposed = typeof change.after === "string" ? change.after : "";
      const replacement = decision?.replacement?.trim() || proposed;
      if (!replacement || !/^[a-zA-Z0-9]+$/.test(replacement)) {
        throw new AppError("INVALID_ARGUMENT", `Accepted change '${change.id}' requires an alphanumeric replacement`);
      }
      tags[index] = replacement;
    }
    applied.push(change);
  }
  if (applied.length) writeTags(article, tags);
  return applied;
}

function serialize(article: ParsedArticle): string {
  const yaml = article.frontmatterDocument.toString();
  return `---\n${yaml}${yaml.endsWith("\n") ? "" : "\n"}---\n${article.body}`;
}

export async function applyFixes(
  file: string,
  expectedContentHash: string,
  expectedPreviewHash: string,
  decisions: FixDecisions,
  config: ServerConfig,
): Promise<FixApplyResult> {
  const safePath = await resolveSafeExistingPath(file, config.workspaceRoot);
  const content = await (await import("node:fs/promises")).readFile(safePath, "utf8");
  if (sha256(content) !== expectedContentHash) throw new AppError("STALE_PREVIEW", "File changed after the preview; request a new preview");
  const parsed = parseArticle(content);
  if (parsed.kind !== "parsed") throw new AppError("INVALID_ARGUMENT", "Only valid frontmatter can be fixed");
  const changes = planFixes(parsed.article);
  if (sha256(stableChanges(changes)) !== expectedPreviewHash) throw new AppError("PREVIEW_MISMATCH", "Fix plan no longer matches the preview");
  const applied = applyPlan(parsed.article, changes, decisions);
  if (!applied.length) return { file, applied: [], postFixDiagnostics: (await validateOne(file, config)).results[0]?.diagnostics ?? [] };

  const output = serialize(parsed.article);
  const mode = (await stat(safePath)).mode;
  const temp = join(dirname(safePath), `.${randomBytes(12).toString("hex")}.tmp`);
  let handle;
  try {
    handle = await open(temp, "wx", mode);
    await handle.writeFile(output, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    const current = await (await import("node:fs/promises")).readFile(safePath, "utf8");
    if (sha256(current) !== expectedContentHash) throw new AppError("STALE_PREVIEW", "File changed while fixes were being applied");
    await resolveSafeExistingPath(file, config.workspaceRoot);
    await rename(temp, safePath);
    try {
      const parent = await open(dirname(safePath), "r");
      await parent.sync();
      await parent.close();
    } catch { /* best effort */ }
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
  return { file, applied, postFixDiagnostics: (await validateOne(file, config)).results[0]?.diagnostics ?? [] };
}
