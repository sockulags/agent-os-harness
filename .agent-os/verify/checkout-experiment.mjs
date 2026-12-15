// Diagnostic only: time `git worktree add` under different storage conditions.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
const reference = JSON.parse(readFileSync(new URL("thread-reference.json", import.meta.url), "utf8"));
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const variants = {
  default: [],
  nofsync: ["-c", "core.fsync=none"],
  writeout: ["-c", "core.fsyncMethod=writeout-only"],
};
console.log(git("--version"), git("config", "--show-origin", "--get-regexp", "^core\\.").trim());
const repos = {};
for (const key of Object.keys(variants)) {
  const root = mkdtempSync(join(tmpdir(), "exp-"));
  const repo = join(root, "repo");
  git("clone", "--quiet", "--no-hardlinks", "--no-checkout", ".", repo);
  git("-C", repo, "checkout", "--quiet", "--detach", reference.fixture);
  repos[key] = { root, repo, times: [] };
}
let n = 0;
for (let i = 0; i < 24; i++) {
  for (const [key, entry] of Object.entries(repos)) {
    const target = join(entry.root, `wt-${n++}`);
    const start = process.hrtime.bigint();
    git(...variants[key], "-C", entry.repo, "-c", "checkout.workers=12", "worktree", "add", "--detach", "--quiet", target, "HEAD");
    entry.times.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
}
for (const [key, { times }] of Object.entries(repos)) {
  const sorted = [...times].sort((a, b) => a - b);
  console.log(`CHECKOUT ${key} median ${sorted[12].toFixed(0)} p95 ${sorted[22].toFixed(0)} all ${times.map(x => x.toFixed(0)).join(" ")}`);
}
