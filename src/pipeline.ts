import { opendir, realpath, stat } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { readArticle } from "./file-reader.js";
import { parseArticle } from "./frontmatter-parser.js";
import { resolveSafeExistingPath } from "./path-resolver.js";
import { computeStatus, runRules, sortDiagnostics } from "./rule-engine.js";
import {
  AppError,
  toOperationalError,
  type Diagnostic,
  type OperationalError,
  type ServerConfig,
  type ValidationResult,
} from "./types.js";

function aggregate(
  attempts: Array<{ file: string; diagnostics: Diagnostic[]; error?: OperationalError }>,
): ValidationResult {
  const diagnostics = sortDiagnostics(attempts.flatMap((item) => item.diagnostics));
  const operationalErrors = attempts.flatMap((item) => item.error ? [item.error] : []);
  return {
    status: computeStatus(diagnostics, operationalErrors),
    filesScanned: attempts.length,
    errorCount: diagnostics.filter((item) => item.severity === "error").length,
    warningCount: diagnostics.filter((item) => item.severity === "warning").length,
    infoCount: diagnostics.filter((item) => item.severity === "info").length,
    results: attempts.map(({ file, diagnostics: items }) => ({ file, diagnostics: sortDiagnostics(items) }))
      .sort((a, b) => a.file.localeCompare(b.file)),
    operationalErrors,
  };
}

export async function validateOne(userPath: string, config: ServerConfig): Promise<ValidationResult> {
  const safePath = await resolveSafeExistingPath(userPath, config.workspaceRoot);
  const source = await readArticle(safePath, config.workspaceRoot, config.maxFileSizeBytes);
  const parseResult = parseArticle(source.content);
  const diagnostics = runRules({
    filePath: source.relativePath,
    parseResult,
    rawContent: source.content,
  }, config.phase2Liquid);
  return aggregate([{ file: source.relativePath, diagnostics }]);
}

export async function discoverMarkdownFiles(directoryAbs: string, workspaceRoot: string): Promise<string[]> {
  const root = await realpath(workspaceRoot);
  const found: string[] = [];
  async function scan(directory: string): Promise<void> {
    const entries = await opendir(directory);
    for await (const entry of entries) {
      const fullPath = resolve(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await scan(fullPath);
      else if (entry.isFile() && entry.name.endsWith(".md")) {
        found.push(relative(root, fullPath).split("\\").join("/"));
      }
    }
  }
  await scan(directoryAbs);
  return found.sort();
}

export async function validateMany(paths: string[], config: ServerConfig): Promise<ValidationResult> {
  const attempts = await Promise.all(paths.map(async (file) => {
    try {
      const result = await validateOne(file, config);
      return { file: result.results[0]?.file ?? file, diagnostics: result.results[0]?.diagnostics ?? [] };
    } catch (error) {
      return { file, diagnostics: [], error: toOperationalError(error) };
    }
  }));
  return aggregate(attempts);
}

export async function validateDirectory(userDirectory: string, config: ServerConfig): Promise<ValidationResult> {
  let safeDirectory: string;
  try {
    safeDirectory = await resolveSafeExistingPath(userDirectory, config.workspaceRoot);
    if (!(await stat(safeDirectory)).isDirectory()) throw new AppError("DIR_NOT_FOUND", "Requested path is not a directory");
  } catch (error) {
    if (error instanceof AppError && error.code === "FILE_NOT_FOUND") {
      throw new AppError("DIR_NOT_FOUND", "Requested directory does not exist", error.details);
    }
    throw error;
  }
  return validateMany(await discoverMarkdownFiles(safeDirectory, config.workspaceRoot), config);
}

export function emptyValidationResult(): ValidationResult {
  return aggregate([]);
}
