import { readFile } from "node:fs/promises";
import { relative } from "node:path";
import { applyFixes, createFixPreview } from "../fixer.js";
import { parseArticle } from "../frontmatter-parser.js";
import { resolveSafeExistingPath } from "../path-resolver.js";
import { runRules } from "../rule-engine.js";
import {
  AppError,
  toOperationalError,
  type FixApplyResult,
  type FixDecisions,
  type FixPreviewResult,
  type ServerConfig,
  type ToolEnvelope,
} from "../types.js";

export interface FixArticleArgs {
  file: string;
  mode?: "preview" | "apply";
  contentHash?: string;
  previewHash?: string;
  decisions?: FixDecisions;
}

export async function handleFixArticle(
  args: FixArticleArgs,
  config: ServerConfig,
): Promise<ToolEnvelope<FixPreviewResult | FixApplyResult>> {
  try {
    if ((args.mode ?? "preview") === "apply") {
      if (!args.contentHash || !args.previewHash) {
        throw new AppError("INVALID_ARGUMENT", "Apply mode requires contentHash and previewHash from a preview");
      }
      return { ok: true, data: await applyFixes(args.file, args.contentHash, args.previewHash, args.decisions ?? {}, config) };
    }
    const safePath = await resolveSafeExistingPath(args.file, config.workspaceRoot);
    const content = await readFile(safePath, "utf8");
    const parsed = parseArticle(content);
    if (parsed.kind !== "parsed") throw new AppError("INVALID_ARGUMENT", "Only articles with valid frontmatter can be fixed");
    const file = relative(config.workspaceRoot, safePath).split("\\").join("/");
    const diagnostics = runRules({ filePath: file, parseResult: parsed, rawContent: content }, config.phase2Liquid);
    return { ok: true, data: createFixPreview(file, content, parsed.article, diagnostics) };
  } catch (error) {
    return { ok: false, error: toOperationalError(error) };
  }
}
