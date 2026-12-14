import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

const limit = 500;
const tracked = () => execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0").filter(path => /\.(rs|[cm]?[jt]sx?|css)$/.test(path) && !path.startsWith("apps/desktop/src/contracts/"));
const count = source => source === "" ? 0 : source.split("\n").length - Number(source.endsWith("\n"));
const legacy = JSON.parse(readFileSync(new URL("./file-limits.json", import.meta.url), "utf8"));

function violations(paths, read, limits) {
  return paths.flatMap(path => {
    const lines = count(read(path));
    const max = limits[path] ?? limit;
    if (lines > max) return [path + " has " + lines + " lines. Split it into focused modules (max " + max + ")."];
    return [];
  });
}

test("handwritten source files stay within the line budget", () => {
  const paths = tracked();
  const read = path => readFileSync(path, "utf8");
  assert.deepEqual(violations(paths, read, legacy), []);
  const current = Object.fromEntries(paths.map(path => [path, count(read(path))])
    .filter(([, lines]) => lines > limit));
  assert.deepEqual(legacy, current, "Lower ceilings after splitting files. Never raise them.");
});

test("line budgets count blank lines, CRLF and unterminated last lines", () => {
  assert.equal(count(""), 0);
  assert.equal(count("a\r\n\r\nb"), 3);
  assert.equal(count("a\r\n\r\nb\r\n"), 3);
  const files = ["new.rs", "old.ts"];
  const limits = { "old.ts": limit + 1 };
  assert.equal(violations(files, () => "\n".repeat(limit), limits).length, 0);
  assert.equal(violations(files, () => "\n".repeat(limit + 1), limits).length, 1);
  assert.equal(violations(files, () => "\n".repeat(limit + 2), limits).length, 2);
});
