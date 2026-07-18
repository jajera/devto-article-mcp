import { getChangedArticles } from "../git-adapter.js";
import { validateMany } from "../pipeline.js";
import { toOperationalError, type ServerConfig, type ToolEnvelope, type ValidationResult } from "../types.js";

export async function handleValidateChangedArticles(
  base: string | undefined,
  config: ServerConfig,
): Promise<ToolEnvelope<ValidationResult>> {
  try {
    const changed = await getChangedArticles(config.workspaceRoot, config.articlesRoot, base);
    return { ok: true, data: await validateMany(changed.map((item) => item.path), config) };
  } catch (error) {
    return { ok: false, error: toOperationalError(error) };
  }
}
