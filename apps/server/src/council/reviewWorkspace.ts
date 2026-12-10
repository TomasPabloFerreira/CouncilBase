import { execFile } from "node:child_process";
import { copyFile, mkdir, realpath, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { resolve, dirname, join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execute = promisify(execFile);
const sha = /^[a-f0-9]{40}$/;
function paths(reviewId: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reviewId))
    throw new Error("Invalid review ID.");
  const dir = join(homedir(), ".councilbase", "reviews", reviewId);
  const workspace = join(dir, "thread");
  return { dir, workspace, bare: join(dir, "repository.git"), fix: join(workspace, "fix") };
}

function skillSource() {
  for (const start of [dirname(fileURLToPath(import.meta.url)), process.cwd()]) {
    for (let dir = start; dirname(dir) !== dir; dir = dirname(dir)) {
      const file = join(dir, ".agents/skills/councilbase-review/SKILL.md");
      if (existsSync(file)) return file;
    }
  }
  throw new Error("CouncilBase review skill was not found.");
}

export async function prepareReviewWorkspace(reviewId: string) {
  const { workspace } = paths(reviewId);
  const skill = skillSource();
  for (const family of [".agents", ".claude"]) {
    const dir = join(workspace, family, "skills", "councilbase-review");
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await copyFile(skill, join(dir, "SKILL.md"));
  }
  const guidance =
    "A bare review UUID starts or resumes the councilbase-review skill. Read .agents/skills/councilbase-review/SKILL.md before acting. Only the isolated fix worktree may contain repository edits.\n";
  await Promise.all(
    ["AGENTS.md", "CLAUDE.md"].map((name) =>
      writeFile(join(workspace, name), guidance, { mode: 0o600 }),
    ),
  );
  return workspace;
}

async function git(cwd: string, args: string[]) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1" };
  for (const key of [
    "GITHUB_TOKEN",
    "GH_TOKEN",
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_CONFIG_PARAMETERS",
    "GIT_CONFIG_COUNT",
  ])
    Reflect.deleteProperty(env, key);
  const { stdout } = await execute(
    "git",
    [
      "-c",
      "core.hooksPath=" + (process.platform === "win32" ? "NUL" : "/dev/null"),
      "-c",
      "credential.helper=",
      "-c",
      "credential.helper=!gh auth git-credential",
      ...args,
    ],
    { cwd, env, maxBuffer: 4 * 1024 * 1024, timeout: 120000, encoding: "buffer" },
  );
  return stdout;
}

export async function prepareFix(
  reviewId: string,
  repository: string,
  ref: string,
  target: string,
) {
  if (
    !/^[a-z0-9_-]+\/[a-z0-9_.-]+$/i.test(repository) ||
    !sha.test(target) ||
    !ref ||
    ref.startsWith("-")
  )
    throw new Error("Invalid fix base.");
  const { dir, bare, fix } = paths(reviewId);
  await prepareReviewWorkspace(reviewId);
  if (!existsSync(join(fix, ".git"))) {
    await git(dir, ["init", "--bare", bare]);
    await git(bare, [
      "fetch",
      "--no-tags",
      "--depth=1",
      "https://github.com/" + repository + ".git",
      target,
    ]);
    await git(bare, ["worktree", "add", "--detach", fix, target]);
  }
  await verifyWorktree(reviewId, target);
  return fix;
}

async function verifyWorktree(id: string, target: string) {
  const { bare, fix } = paths(id);
  const common = (await git(fix, ["rev-parse", "--git-common-dir"])).toString().trim();
  if (
    (await realpath(resolve(fix, common))) !== (await realpath(bare)) ||
    (await git(fix, ["rev-parse", "HEAD"])).toString().trim() !== target
  )
    throw new Error("The isolated fix worktree has a different base.");
}

export type PublicationFile = { path: string; content: string | null };

async function snapshot(id: string, target: string, allowedPaths: string[]) {
  const { fix } = paths(id);
  if (!existsSync(join(fix, ".git"))) return null;
  await verifyWorktree(id, target);
  await git(fix, ["add", "--all", "--", "."]);
  const tree = (await git(fix, ["write-tree"])).toString().trim();
  if (!sha.test(tree)) throw new Error("Invalid fix snapshot.");
  const changed = (await git(fix, ["diff", "--no-renames", "--name-only", "-z", target, tree]))
    .toString()
    .split("\0")
    .filter(Boolean);
  if (changed.length > 100 || changed.some((name) => !allowedPaths.includes(name))) {
    throw new Error("Fix changes exceed the reviewed paths.");
  }
  return { fix, tree, target, changed };
}

async function filesAt(source: NonNullable<Awaited<ReturnType<typeof snapshot>>>) {
  const files: PublicationFile[] = [];
  let total = 0;
  for (const path of source.changed) {
    const treeEntry = async (revision: string) => {
      const listing = await git(source.fix, [
        "--literal-pathspecs",
        "ls-tree",
        "-z",
        revision,
        "--",
        path,
      ]);
      if (!listing.length) return null;
      const entry = /^(100644|100755) blob ([0-9a-f]{40})\t/.exec(listing.toString());
      if (!entry) throw new Error("Only regular text files can be published.");
      return { mode: entry[1]!, blob: entry[2]! };
    };
    const [base, next] = await Promise.all([treeEntry(source.target), treeEntry(source.tree)]);
    if (next && next.mode !== (base?.mode ?? "100644"))
      throw new Error("A text fix cannot change executable permissions.");
    const blob = next?.blob ?? base?.blob;
    if (!blob) throw new Error("Invalid file change.");
    const data = await git(source.fix, ["cat-file", "blob", blob]);
    total += data.length;
    if (total > 2 * 1024 * 1024 || data.includes(0))
      throw new Error("Fix is too large or contains binary data.");
    const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
    files.push({ path, content: next ? content : null });
  }
  return files;
}

export async function readPublicationFiles(id: string, target: string, allowedPaths: string[]) {
  const source = await snapshot(id, target, allowedPaths);
  return source ? filesAt(source) : [];
}

export async function readFixPatch(id: string, target: string, allowedPaths: string[]) {
  const source = await snapshot(id, target, allowedPaths);
  if (!source) return { patch: "", files: [] as PublicationFile[] };
  const files = await filesAt(source);
  const patch = (
    await git(source.fix, [
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-renames",
      target,
      source.tree,
    ])
  ).toString();
  return { patch, files };
}
