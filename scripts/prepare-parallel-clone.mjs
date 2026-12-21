// Prepare only a fresh, opt-in local clone. Keep the original object store,
// index, working files and repository-local configuration out of the write path.
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, realpathSync, statfsSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

const MiB = 1024 * 1024;
const limit = 512 * MiB;

function run(folder, ...args) {
  return execFileSync("git", ["--no-optional-locks", "-C", folder, ...args], {
    encoding: "utf8",
    maxBuffer: 16 * MiB,
    timeout: 120000,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" },
  }).trimEnd();
}

function entry(path) {
  return lstatSync(path, { throwIfNoEntry: false });
}

function policy(folder) {
  const dir = join(folder, ".harness");
  if (!entry(dir)) return Buffer.alloc(0);
  if (!entry(dir).isDirectory()) throw Error("Expected a plain project settings directory");
  const file = join(dir, "settings.json");
  if (!entry(file)) return Buffer.alloc(0);
  if (!entry(file).isFile() || entry(file).size > MiB) throw Error("Check project settings first");
  // Include a marker so an empty local file cannot look like an absent file.
  return Buffer.concat([Buffer.from([1]), readFileSync(file)]);
}

function checkClean(folder, revision) {
  if (run(folder, "rev-parse", "HEAD") !== revision ||
      run(folder, "status", "--porcelain=v1", "-z", "--untracked-files=normal"))
    throw Error("Expected a clean project at the original commit");
}

function size(folder) {
  const lines = run(folder, "cat-file", "--batch-all-objects", "--unordered",
    "--batch-check=%(objectsize) %(objectsize:disk)").split("\n");
  let expanded = 0, stored = 0;
  for (const line of lines) {
    if (!/^\d+ \d+$/.test(line)) throw Error("Unexpected object sizes");
    const [raw, disk] = line.split(" ").map(Number);
    expanded += raw;
    stored += disk;
    if (expanded > limit || stored > limit) throw Error("Project exceeds the 512 MiB object budget");
  }
  if (lines.length > 100000) throw Error("Project exceeds the 100000 object budget");
  return { expanded, stored };
}

export function prepare(input, destination) {
  const start = performance.now();
  for (const name of Object.keys(process.env)) {
    if (/^GIT_(DIR|WORK_TREE|COMMON_DIR|NAMESPACE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG.*|QUARANTINE_PATH|SHALLOW_FILE|REPLACE_REF_BASE|TEMPLATE_DIR)$/i.test(name))
      throw Error("Unset Git repository and configuration overrides before preparing a clone");
  }
  const source = realpathSync(input);
  const parent = realpathSync(dirname(resolve(destination)));
  const target = join(parent, basename(resolve(destination)));
  const path = relative(source, target);
  if (!(isAbsolute(path) || path.startsWith(".." + sep)) || entry(target))
    throw Error("Choose a new folder outside the source project");
  const metadata = join(source, ".git");
  if (!entry(metadata)?.isDirectory() || !entry(join(metadata, "objects"))?.isDirectory() ||
      entry(join(metadata, "objects", "info", "alternates")) ||
      entry(join(metadata, "commondir")) || entry(join(source, ".gitmodules")) ||
      run(source, "rev-parse", "--is-shallow-repository") !== "false" ||
      run(source, "config", "--local", "--name-only", "--list").split("\n")
        .some(key => /^(extensions\.partialclone|remote\..*\.promisor|core\.worktree|core\.sparsecheckout)$/i.test(key)))
    throw Error("Use a complete standalone project without submodules or alternate object stores");
  const revision = run(source, "rev-parse", "--verify", "HEAD^{commit}");
  checkClean(source, revision);
  const settings = policy(source);
  if (settings.length && !run(source, "ls-files", "--", ".harness/settings.json"))
    throw Error("Untracked project settings would be lost in a new clone");
  const before = size(source);
  const { bavail, bsize } = statfsSync(parent);
  if (bavail * bsize < before.stored + 3 * before.expanded + 128 * MiB)
    throw Error("Insufficient space for an independent clone and temporary pack");
  // Never reuse or remove an existing directory, even after a failed clone.
  mkdirSync(target, { mode: 0o700 });
  run(parent, "clone", "--local", "--no-hardlinks", "--quiet", "--", source, target);
  checkClean(target, revision);
  if (!settings.equals(policy(target))) throw Error("Project settings changed during clone");
  const initial = size(target);
  const beginPack = performance.now();
  run(target, "-c", "pack.compression=0", "repack", "-a", "-d", "-f", "-F", "--window=0", "-q");
  const packMs = performance.now() - beginPack;
  run(target, "fsck", "--connectivity-only", "--no-dangling");
  checkClean(target, revision);
  checkClean(source, revision);
  if (!settings.equals(policy(source)) || !settings.equals(policy(target)))
    throw Error("Project settings changed during preparation");
  return { target, revision, beforeBytes: initial.stored, afterBytes: size(target).stored,
    packMs, totalMs: performance.now() - start };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4)
      throw Error("Usage: node scripts/prepare-parallel-clone.mjs SOURCE NEW_FOLDER");
    console.log(JSON.stringify(prepare(process.argv[2], process.argv[3]), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
