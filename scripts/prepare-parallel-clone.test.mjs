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
