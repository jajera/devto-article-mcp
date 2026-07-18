import { readFile } from "node:fs/promises";
import { buildDraftRequest } from "../draft-builder.js";
import { createDraft } from "../forem-client.js";
import { parseArticle } from "../frontmatter-parser.js";
import { resolveSafeExistingPath } from "../path-resolver.js";
import { validateOne } from "../pipeline.js";
import {
  AppError,
  toOperationalError,
  type DraftCreateResponse,
  type ServerConfig,
  type ToolEnvelope,
} from "../types.js";

export async function handleCreateDevtoDraft(
  file: string,
  config: ServerConfig,
): Promise<ToolEnvelope<DraftCreateResponse>> {
  try {
    if (!config.devtoApiKey) throw new AppError("API_KEY_MISSING", "Set DEVTO_API_KEY to create a Dev.to draft");
    const validation = await validateOne(file, config);
    if (validation.errorCount > 0) {
      throw new AppError("VALIDATION_BLOCKED", "Draft creation is blocked by validation errors", {
        diagnostics: validation.results.flatMap((result) => result.diagnostics),
      });
    }
    const safePath = await resolveSafeExistingPath(file, config.workspaceRoot);
    const parsed = parseArticle(await readFile(safePath, "utf8"));
    if (parsed.kind !== "parsed") throw new AppError("VALIDATION_BLOCKED", "Valid frontmatter is required");
    const response = await createDraft(buildDraftRequest(parsed.article), config.devtoApiKey, config.devtoApiBaseUrl);
    return { ok: true, data: response };
  } catch (error) {
    return { ok: false, error: toOperationalError(error) };
  }
}
