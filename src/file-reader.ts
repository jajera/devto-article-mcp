import { open } from "node:fs/promises";
import { relative } from "node:path";
import { AppError, type ArticleSource } from "./types.js";

export async function readArticle(
  safeAbsolutePath: string,
  workspaceRoot: string,
  maxFileSizeBytes: number,
): Promise<ArticleSource> {
  let handle;
  try {
    handle = await open(safeAbsolutePath, "r");
    const before = await handle.stat();
    if (!before.isFile()) throw new AppError("NOT_A_FILE", "Requested path is not a regular file");
    if (before.size > maxFileSizeBytes) throw new AppError("FILE_TOO_LARGE", "Article exceeds the configured maximum size", { size: before.size });
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (bytes.byteLength > maxFileSizeBytes || after.size > maxFileSizeBytes) {
      throw new AppError("FILE_TOO_LARGE", "Article exceeds the configured maximum size");
    }
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new AppError("INVALID_ENCODING", "Article is not valid UTF-8");
    }
    return {
      absolutePath: safeAbsolutePath,
      relativePath: relative(workspaceRoot, safeAbsolutePath).split("\\").join("/"),
      content,
      bytes,
      mode: before.mode,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new AppError("FILE_NOT_FOUND", "Requested file does not exist");
    throw new AppError("FILE_UNREADABLE", "Article could not be read");
  } finally {
    await handle?.close().catch(() => undefined);
  }
}
