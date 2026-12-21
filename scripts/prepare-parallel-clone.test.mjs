import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { prepare } from "./prepare-parallel-clone.mjs";

function git(directory, ...args) {
  return execFileSync("git", ["-C", directory, ...args], {encoding:"utf8"}).trimEnd();
}

function repository(t) {
  const root = mkdtempSync(join(tmpdir(), "Harness local Å "));
  t.after(() => rmSync(root, {recursive:true, force:true, maxRetries:3}));
  const source = join(root, "source project");
  mkdirSync(source);
  git(source, "init", "-q");
  git(source, "config", "user.name", "Fixture");
  git(source, "config", "user.email", "fixture@example.invalid");
  git(source, "config", "commit.gpgsign", "false");
  writeFileSync(join(source, "README.md"), "first");
  writeFileSync(join(source, ".gitignore"), ".harness/\n");
  git(source, "add", ".");
  git(source, "commit", "-qm", "base");
  writeFileSync(join(source, "test.bin"), Buffer.alloc(128 * 1024, 7));
  git(source, "add", "test.bin");
  git(source, "commit", "-qm", "second");
  return { source, target:join(root, "new clone"), root };
}

test("fresh local clone preserves history, policy and exclusive worktrees", t => {
  const {source, target, root} = repository(t);
  mkdirSync(join(source, ".harness"));
  writeFileSync(join(source, ".harness/settings.json"), "{}");
  git(source, "add", "-f", ".harness/settings.json");
  git(source, "commit", "-qm", "project policy");
  const head = git(source, "rev-parse", "HEAD");
  const original = git(source, "count-objects", "-v");
  const result = prepare(source, target);
  assert.equal(result.revision, head);
  assert.ok(result.afterBytes > result.beforeBytes);
  assert.equal(git(target, "rev-list", "HEAD"), git(source, "rev-list", "HEAD"));
  assert.equal(readFileSync(join(target, ".harness/settings.json"), "utf8"), "{}");
  assert.equal(git(source, "count-objects", "-v"), original);
  assert.equal(git(target, "status", "--porcelain"), "");
  const copies = [source, target];
  for (let i = 0; i < 3; i++) {
    const dir = join(root, "thread-" + i);
    git(target, "worktree", "add", "--quiet", "--detach", dir, "HEAD");
    copies.push(dir);
    assert.equal(git(dir, "rev-parse", "HEAD"), head);
  }
  const ids = copies.map(dir => statSync(join(dir, "README.md"), {bigint:true}).ino);
  assert.equal(new Set(ids).size, 5);
  writeFileSync(join(copies[2], "README.md"), "a change");
  assert.equal(git(copies[2], "status", "--porcelain"), " M README.md");
  for (const copy of copies.filter(p => p !== copies[2])) {
    assert.equal(readFileSync(join(copy, "README.md"), "utf8"), "first");
    assert.equal(git(copy, "status", "--porcelain"), "");
  }
});

test("refuses occupied destinations, nested folders and modified sources", t => {
  const {source, target} = repository(t);
  mkdirSync(target);
  assert.throws(() => prepare(source, target), /new folder/);
  assert.throws(() => prepare(source, join(source, "inside")), /new folder/);
  writeFileSync(join(source, "README.md"), "pending edit");
  assert.throws(() => prepare(source, target+"2"), /clean project/);
  assert.equal(readFileSync(join(source, "README.md"), "utf8"), "pending edit");
  assert.equal(statSync(target+"2", {throwIfNoEntry:false}), undefined);
});

test("does not silently drop ignored project settings or accept repository redirects", t => {
  const {source, target} = repository(t);
  mkdirSync(join(source, ".harness"));
  writeFileSync(join(source, ".harness/settings.json"), "{}");
  assert.throws(() => prepare(source, target), /settings would be lost/);
  process.env.GIT_OBJECT_DIRECTORY = join(source, ".git/objects");
  try {
    assert.throws(() => prepare(source, target), /overrides/);
  } finally {
    delete process.env.GIT_OBJECT_DIRECTORY;
  }
  assert.equal(statSync(target, {throwIfNoEntry:false}), undefined);
});

test("only distinct large files at the selected commit need fast storage", t => {
  const {source, target} = repository(t);
  const historic = Buffer.alloc(2 * 1024 * 1024, 8);
  writeFileSync(join(source, "old.bin"), historic);
  git(source, "add", "old.bin");
  git(source, "commit", "-qm", "old");
  git(source, "rm", "-q", "old.bin");
  writeFileSync(join(source, "duplicate.bin"), readFileSync(join(source, "test.bin")));
  writeFileSync(join(source, "threshold"), Buffer.alloc(65536, 5));
  writeFileSync(join(source, "small"), Buffer.alloc(65535, 1));
  git(source, "add", ".");
  git(source, "commit", "-qm", "current files");
  const original = git(source, "count-objects", "-v");
  const reduced = prepare(source, target);
  const full = prepare(source, target + " full", true);
  assert.deepEqual(reduced.checkout, {blobs: 2, bytes: 3 * 65536});
  assert.equal(full.checkout, null);
  assert.ok(reduced.afterBytes < full.afterBytes - historic.length / 2);
  assert.equal(git(source, "count-objects", "-v"), original);
  assert.deepEqual(execFileSync("git", ["-C", target, "show", "HEAD^:old.bin"],
    {maxBuffer: 3 * 1024 * 1024}), historic);
  for (const folder of [target, full.target]) {
    git(folder, "fsck", "--full", "--no-dangling");
    assert.equal(git(folder, "rev-list", "--all"), git(source, "rev-list", "--all"));
  }
});

test("a small checkout needs no repack even with an old binary in history", t => {
  const {source, target} = repository(t);
  git(source, "rm", "-q", "test.bin");
  git(source, "commit", "-qm", "small tree");
  const result = prepare(source, target);
  assert.deepEqual(result.checkout, {blobs: 0, bytes: 0});
  assert.equal(result.afterBytes, result.beforeBytes);
  git(target, "fsck", "--full", "--no-dangling");
});

test("the clone's commit graph only covers retained objects", t => {
  const {source, target} = repository(t);
  const head = git(source, "rev-parse", "HEAD");
  const tree = git(source, "rev-parse", "HEAD^{tree}");
  const other = git(source, "commit-tree", tree, "-p", head, "-m", "remote only");
  git(source, "update-ref", "refs/remotes/upstream/other", other);
  git(source, "repack", "-adq");
  git(source, "commit-graph", "write", "--reachable", "--split");
  const oldGraph = join(source, ".git/objects/info/commit-graphs/commit-graph-chain");
  const before = readFileSync(oldGraph);
  for (const full of [false, true]) {
    const result = prepare(source, target + Number(full), full);
    git(result.target, "fsck", "--full", "--no-dangling");
    git(result.target, "commit-graph", "verify");
    assert.equal(git(result.target, "rev-parse", "HEAD"), head);
    assert.equal(git(source, "rev-parse", "refs/remotes/upstream/other"), other);
    assert.deepEqual(readFileSync(oldGraph), before);
  }
});

test("first checkout uses the packed tree and keeps clone's branch selection", t => {
  const {source, target} = repository(t);
  git(source, "switch", "-qc", "dev");
  writeFileSync(join(source, ".gitattributes"), "*.dat text eol=crlf\n");
  writeFileSync(join(source, "lines.dat"), "A\r\nB\r\n");
  git(source, "add", ".");
  git(source, "commit", "-qm", "tree with attributes");
  for (const detached of [false, true]) {
    if (detached) {
      git(source, "checkout", "--quiet", "--detach");
      git(source, "commit", "--allow-empty", "-qm", "detached commit");
    }
    const result = prepare(source, target + Number(detached));
    assert.ok(result.checkoutMs > 0 && result.totalMs >= result.checkoutMs + result.packMs);
    assert.equal(git(result.target, "branch", "--show-current"), detached ? "" : "dev");
    assert.equal(git(result.target, "status", "--porcelain"), "");
    assert.equal(readFileSync(join(result.target, "lines.dat"), "utf8"), "A\r\nB\r\n");
    assert.deepEqual(readFileSync(join(result.target, "test.bin")), Buffer.alloc(128 * 1024, 7));
    git(result.target, "fsck", "--full", "--no-dangling");
  }
});
