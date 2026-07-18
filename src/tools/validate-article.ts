import { validateOne } from "../pipeline.js";
import { toOperationalError, type ServerConfig, type ToolEnvelope, type ValidationResult } from "../types.js";

export async function handleValidateArticle(
  file: string,
  config: ServerConfig,
): Promise<ToolEnvelope<ValidationResult>> {
  try {
    return { ok: true, data: await validateOne(file, config) };
  } catch (error) {
    return { ok: false, error: toOperationalError(error) };
  }
}
