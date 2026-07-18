import { isAbsolute, resolve } from "node:path";
import { realpathSync } from "node:fs";
import { AppError, type ServerConfig } from "./types.js";

const LOG_LEVELS = new Set(["debug", "info", "warn", "error"]);

export function loadConfig(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): ServerConfig {
  try {
    const configuredRoot = env.WORKSPACE_ROOT ?? env.DEVTO_WORKSPACE_ROOT ?? cwd;
    const workspaceRoot = realpathSync(resolve(configuredRoot));
    const articlesRoot = env.ARTICLES_ROOT ?? "articles";
    if (!articlesRoot || isAbsolute(articlesRoot)) throw new Error("ARTICLES_ROOT must be a non-empty relative path");

    const devtoApiBaseUrl = env.DEVTO_API_BASE_URL ?? "https://dev.to/api";
    const url = new URL(devtoApiBaseUrl);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("DEVTO_API_BASE_URL must use http or https");
    const loopback = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
    if (url.protocol !== "https:" && !loopback) throw new Error("DEVTO_API_BASE_URL must use HTTPS except for loopback tests");

    const logLevel = env.LOG_LEVEL ?? "info";
    if (!LOG_LEVELS.has(logLevel)) throw new Error("LOG_LEVEL must be debug, info, warn, or error");

    const maxFileSizeBytes = Number(env.MAX_FILE_SIZE_BYTES ?? 1_048_576);
    if (!Number.isSafeInteger(maxFileSizeBytes) || maxFileSizeBytes <= 0) {
      throw new Error("MAX_FILE_SIZE_BYTES must be a positive integer");
    }

    return {
      workspaceRoot,
      articlesRoot,
      devtoApiKey: env.DEVTO_API_KEY?.trim() || null,
      devtoApiBaseUrl: url.toString().replace(/\/$/, ""),
      logLevel: logLevel as ServerConfig["logLevel"],
      maxFileSizeBytes,
      phase2Liquid: env.PHASE2_LIQUID === "true",
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("CONFIG_INVALID", error instanceof Error ? error.message : "Invalid configuration");
  }
}
