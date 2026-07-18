import { execFile } from "node:child_process";
import { relative } from "node:path";
import { promisify } from "node:util";
import { AppError, type ChangedFile } from "./types.js";

const exec = promisify(execFile);

async function git(args: string[], cwd: string): Promise<string> {
  try {
    const { stdout } = await exec("git", args, { cwd, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
    return stdout;
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException & { stderr?: string };
    if (nodeError.code === "ENOENT") throw new AppError("GIT_UNAVAILABLE", "Git is not installed or unavailable");
    throw error;
  }
}

function qualifies(path: string, articlesRoot: string): boolean {
  const normalized = path.split("\\").join("/");
  const root = articlesRoot.replace(/\/+$/, "");
  return normalized.endsWith(".md") && (normalized === root || normalized.startsWith(`${root}/`))
    && !normalized.split("/").includes("..");
}

function parseStatus(output: string, articlesRoot: string): ChangedFile[] {
  const fields = output.split("\0").filter(Boolean);
  const result: ChangedFile[] = [];
  for (let i = 0; i < fields.length; i++) {
    const record = fields[i]!;
    const status = record.slice(0, 2);
    let path = record.slice(3);
    if (status.includes("R")) path = fields[++i] ?? path;
    if (status.includes("D") || !qualifies(path, articlesRoot)) continue;
    result.push({ path, status: status === "??" ? "untracked" : status.includes("A") ? "added" : "modified" });
  }
  return result;
}

function parseDiff(output: string, articlesRoot: string): ChangedFile[] {
  const fields = output.split("\0").filter(Boolean);
  const result: ChangedFile[] = [];
  for (let i = 0; i < fields.length;) {
    const status = fields[i++]!;
    let path = fields[i++] ?? "";
    if (status.startsWith("R")) path = fields[i++] ?? path;
    if (!qualifies(path, articlesRoot)) continue;
    result.push({ path, status: status.startsWith("A") ? "added" : "modified" });
  }
  return result;
}

export async function getChangedArticles(
  workspaceRoot: string,
  articlesRoot: string,
  base?: string,
): Promise<ChangedFile[]> {
  try {
    await git(["rev-parse", "--is-inside-work-tree"], workspaceRoot);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("GIT_UNAVAILABLE", "Workspace is not a Git repository");
  }

  const statusOutput = await git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", articlesRoot], workspaceRoot);
  const changed = parseStatus(statusOutput, articlesRoot);
  if (base) {
    let objectId: string;
    try {
      objectId = (await git(["rev-parse", "--verify", "--end-of-options", `${base}^{commit}`], workspaceRoot)).trim();
    } catch {
      throw new AppError("GIT_INVALID_REF", `Git base reference '${base}' is invalid`);
    }
    const diff = await git(["diff", "--name-status", "-z", "--diff-filter=AMR", objectId, "--", articlesRoot], workspaceRoot);
    changed.push(...parseDiff(diff, articlesRoot));
  }
  const byPath = new Map(changed.map((item) => [item.path, item]));
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
}

export function normalizeArticlesRoot(workspaceRoot: string, absoluteRoot: string): string {
  return relative(workspaceRoot, absoluteRoot).split("\\").join("/");
}
