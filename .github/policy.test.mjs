import "./file-limits.test.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(path, "utf8");
const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);

function violations(path, source) {
  const errors = [];
  if (/(^|\/)(\.harness|\.env(?:\.(?!example$|sample$)[^/]+)?|auth\.json|credentials\.json)(\/|$)|\.(key|pfx|p12)$/i.test(path))
    errors.push("private state");
  if (/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(source))
    errors.push("private key material");
  if (path.endsWith(".rs")) {
    if (!path.startsWith("crates/contracts/") && /\bts_rs\b|#\[ts\(/.test(source))
      errors.push("contract export outside crates/contracts");
    if (path.startsWith("crates/") && /Command::new\(\s*"node(?:\.exe)?"/i.test(source))
      errors.push("direct Node launch");
    // Standalone test files, inline test modules and individual Rust tests.
    const standalone = /(?:^|\/)(?:tests?|\w+_tests)(?:\/|\.rs$)/.test(path);
    const tests = standalone ? source : [...source.matchAll(
      /^([ \t]*)#\[(?:cfg\(test\)|(?:tokio::)?test(?:\(.*\))?)\][^;{]*\{(?:[^\n]*\}$|[\s\S]*?^\1\})/gm
    )].map(match => match[0]).join("\n");
    if (/\b(?:sleep|sleep_until|park_timeout)\s*\(/.test(tests)) errors.push("timed Rust test");
  }
  if (/\.test\.tsx?$/.test(path) && /\b(?:setTimeout|setInterval|sleep|retry|poll)\s*\(/.test(source))
    errors.push("timed UI test");
  if (/^crates\/core\/.*\.(sh|cmd|bat|ps1)$/.test(path)) errors.push("core shell script");
  // The base reaches an add-on through the list of them, so that one that is off leaves no trace.
  const test = /\.test\.tsx?$|\/fixtures\/|\/tests(?:\/|\.rs$)/.test(path);
  if (!test && (/^apps\/desktop\/src\/(?!addons\/)/.test(path) && /["'][^"'\n]*\baddons\/[\w-]+\//.test(source)
    || /^crates\/core\/src\/(?!addons[/.])/.test(path) && /\baddons::(?:\{|[a-z_]+::)/.test(source)))
    errors.push("the base knows an add-on by name");
  return errors;
}

test("repository boundaries", () => {
  const errors = files.flatMap(path =>
    violations(path, /\.(rs|tsx?|js|mjs|json|yaml|yml|toml|pem|md|txt)$/i.test(path) ? read(path) : "").map(error => path + " " + error));
  assert.deepEqual(errors, []);
});

test("reject representative violations without banning runtime timers", () => {
  for (const [file, text] of [
    [".env.local", ""], ["config.pem", "-----BEGIN " + "PRIVATE KEY-----"],
    [".harness/state", ""], ["crates/core/x.sh", ""], ["src/a.rs", "use ts_rs::TS;"],
    ["crates/a.rs", 'Command::new("node")'], ["ui.test.ts", "setTimeout(fn, 30)"],
    ["src/module/tests.rs", "fn helper() { sleep(d); }"], ["src/server_tests.rs", "sleep(d);"],
    ["src/a.rs", "#[tokio::test]\nasync fn example() { tokio::time::sleep(d).await; }"],
    ["src/a.rs", "#[cfg(test)]\nmod tests {\n    fn first() {}\n    fn second() { sleep(d); }\n}"],
    ["src/a.rs", "#[cfg(test)] mod tests { tokio::time::sleep(t).await; }"],
    ["apps/desktop/src/App.tsx", 'import { slides } from "@/addons/slides/deck";'],
    ["crates/core/src/view.rs", "use crate::addons::slides::style;"],
  ]) assert.equal(violations(file, text).length, 1, file);
  assert.deepEqual(violations(".env.example", ""), []);
  assert.deepEqual(violations("src/x.rs", "#[cfg(test)]\nmod tests;\nfn run() { sleep(d); }"), []);
  assert.deepEqual(violations("src/x.rs", "tokio::time::sleep(t).await;"), []);
});

test("only the contracts crate exports UI types and it has no workspace dependencies", () => {
  const { packages } = JSON.parse(execFileSync("cargo", [
    "metadata", "--locked", "--format-version=1", "--no-deps",
  ], { encoding: "utf8" }));
  const names = new Set(packages.map(pkg => pkg.name));
  assert.ok(names.has("harness-contracts"));
  for (const pkg of packages) {
    for (const dep of pkg.dependencies) {
      if (dep.name === "ts-rs") assert.equal(pkg.name, "harness-contracts");
      if (pkg.name === "harness-contracts") assert.ok(!names.has(dep.name), dep.name);
    }
  }
});

function unitKeys(units) {
  const keys = new Set();
  for (const [key, title] of units) {
    assert.match(key, /^U[1-9]\d*$/);
    assert.ok(title.trim());
    assert.ok(!keys.has(key), "Duplicate " + key);
    keys.add(key);
  }
  return keys;
}

const registries = new Map(files.filter(path => /^intents\/[^/]+\/units\.json$/.test(path))
  .map(path => [path.split("/")[1], unitKeys(JSON.parse(read(path)))]));

test("workflows name each action by commit and the pinned Rust version", () => {
  const [, rust] = read("rust-toolchain.toml").match(/channel = "([\d.]+)"/);
  for (const path of files.filter(path => /^\.github\/workflows\/.+\.ya?ml$/.test(path))) {
    const source = read(path);
    for (const [, action] of source.matchAll(/uses:\s*(\S+)/g)) assert.match(action, /@[0-9a-f]{40}$/, path);
    for (const [, version] of source.matchAll(/toolchain:\s*(\S+)/g)) assert.equal(version, rust, path);
  }
});

test("delivery keys stay unique", () => {
  assert.throws(() => unitKeys([["U1", "A"], ["U1", "B"]]), /Duplicate/);
  assert.throws(() => unitKeys([["U01", "A"]]));
});

function checkUnit({ head, base, body }) {
  const labels = [...(body ?? "").matchAll(/^[ \t]*Intent-Unit:[ \t]*([\w-]+)\/(U\d+)[ \t]*$/gm)];
  if (!head.ref.startsWith("agent/") && !labels.length) return;
  assert.equal(base.ref, "main");
  assert.equal(labels.length, 1, "Expected one Intent-Unit line");
  assert.match(head.ref, new RegExp("^agent/" + labels[0][2] + "-[a-z0-9][a-z0-9-]*$"));
  assert.ok(registries.get(labels[0][1])?.has(labels[0][2]), "Unknown intent or unit");
}

test("unit branch and pull request agree", () => {
  const pr = { head: { ref: "agent/U73-example" }, base: { ref: "main" }, body: "Intent-Unit: 2026-12-harness/U73" };
  checkUnit(pr);
  checkUnit({ head: { ref: "release/1.0" }, body: null });
  assert.throws(() => checkUnit({ ...pr, base: { ref: "other" } }));
  assert.throws(() => checkUnit({ ...pr, head: { ref: "agent/U999-example" },
    body: "Intent-Unit: 2026-12-harness/U999" }), /Unknown/);
  for (const body of ["", pr.body + "\n" + pr.body, pr.body.replace("73", "74")])
    assert.throws(() => checkUnit({ ...pr, body }));
  if (process.env.GITHUB_EVENT_NAME === "pull_request")
    checkUnit(JSON.parse(read(process.env.GITHUB_EVENT_PATH)).pull_request);
});
