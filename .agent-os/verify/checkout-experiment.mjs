// Diagnostic only: time `git worktree add` with different checkout.workers values.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
const reference = JSON.parse(readFileSync(new URL("thread-reference.json", import.meta.url), "utf8"));
const root = mkdtempSync(join(tmpdir(), "checkout-exp-"));
const repo = join(root, "repo");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
git("clone", "--quiet", "--no-hardlinks", "--no-checkout", ".", repo);
git("-C", repo, "checkout", "--quiet", "--detach", reference.fixture);
const variants = [["1"], ["2"], ["4"], ["12"], ["0"]];
const times = Object.fromEntries(variants.map(v => [v.join(), []]));
let n = 0;
for (let i = 0; i < 16; i++) {
  for (const v of variants) {
    const target = join(root, `wt-${n++}`);
    const start = process.hrtime.bigint();
    git("-C", repo, "-c", `checkout.workers=${v[0]}`, "worktree", "add", "--detach", "--quiet", target, "HEAD");
    times[v.join()].push(Number(process.hrtime.bigint() - start) / 1e6);
  }
}
for (const [key, list] of Object.entries(times)) {
  const sorted = [...list].sort((a, b) => a - b);
  console.log(`CHECKOUT workers=${key} median ${sorted[8].toFixed(0)} p95 ${sorted[15].toFixed(0)} all ${list.map(x => x.toFixed(0)).join(" ")}`);
}
