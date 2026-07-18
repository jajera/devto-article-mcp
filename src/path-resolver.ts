import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { AppError } from "./types.js";

export function isWithinRoot(candidate: string, root: string): boolean {
  const rel = relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function assertInput(userPath: string): void {
  if (!userPath || userPath.includes("\0")) throw new AppError("INVALID_ARGUMENT", "Path must be non-empty and contain no NUL bytes");
}

export async function resolveSafeExistingPath(userPath: string, workspaceRoot: string): Promise<string> {
  assertInput(userPath);
  const root = await realpath(workspaceRoot);
  const candidate = resolve(root, userPath);
  if (!isWithinRoot(candidate, root)) throw new AppError("PATH_ESCAPE", "Path escapes the workspace root", { path: userPath });
  try {
    const canonical = await realpath(candidate);
    if (!isWithinRoot(canonical, root)) throw new AppError("PATH_ESCAPE", "Symbolic link escapes the workspace root", { path: userPath });
    return canonical;
  } catch (error) {
    if (error instanceof AppError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new AppError("FILE_NOT_FOUND", "Requested path does not exist", { path: userPath });
    throw new AppError("FILE_UNREADABLE", "Requested path cannot be resolved", { path: userPath });
  }
}

export async function resolveSafeParent(
  userPath: string,
  workspaceRoot: string,
): Promise<{ targetPath: string; realParent: string }> {
  assertInput(userPath);
  const root = await realpath(workspaceRoot);
  const targetPath = resolve(root, userPath);
  if (!isWithinRoot(targetPath, root)) throw new AppError("PATH_ESCAPE", "Path escapes the workspace root", { path: userPath });
  let realParent: string;
  try {
    realParent = await realpath(dirname(targetPath));
    await lstat(realParent);
  } catch {
    throw new AppError("DIR_NOT_FOUND", "Parent directory does not exist", { path: userPath });
  }
  if (!isWithinRoot(realParent, root)) throw new AppError("PATH_ESCAPE", "Parent directory escapes the workspace root", { path: userPath });
  return { targetPath, realParent };
}
