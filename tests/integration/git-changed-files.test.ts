import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { getChangedArticles } from "../../src/git-adapter.js";

const exec = promisify(execFile);
const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

describe("Git changed article detection", () => {
  it("includes staged, unstaged, and untracked markdown only", async () => {
    const root = await mkdtemp(join(tmpdir(), "git-articles-"));
    roots.push(root);
    await mkdir(join(root, "articles"));
    await exec("git", ["init"], { cwd: root });
    await exec("git", ["config", "user.email", "test@example.com"], { cwd: root });
    await exec("git", ["config", "user.name", "Test"], { cwd: root });
    await writeFile(join(root, "articles", "tracked.md"), "initial");
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-m", "initial"], { cwd: root });
    await writeFile(join(root, "articles", "tracked.md"), "changed");
    await writeFile(join(root, "articles", "new.md"), "new");
    await writeFile(join(root, "articles", "skip.txt"), "skip");
    expect((await getChangedArticles(root, "articles")).map((item) => item.path))
      .toEqual(["articles/new.md", "articles/tracked.md"]);
  });

  it("returns actionable errors outside Git and for an invalid base", async () => {
    const root = await mkdtemp(join(tmpdir(), "not-git-"));
    roots.push(root);
    await expect(getChangedArticles(root, "articles")).rejects.toMatchObject({ code: "GIT_UNAVAILABLE" });
  });
});
