import { validateDirectory } from "../pipeline.js";
import { toOperationalError, type ServerConfig, type ToolEnvelope, type ValidationResult } from "../types.js";

export async function handleValidateArticles(
  directory: string | undefined,
  config: ServerConfig,
): Promise<ToolEnvelope<ValidationResult>> {
  try {
    return { ok: true, data: await validateDirectory(directory ?? config.articlesRoot, config) };
  } catch (error) {
    return { ok: false, error: toOperationalError(error) };
  }
}
