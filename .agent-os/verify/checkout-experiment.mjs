// Diagnostic only: time `git worktree add` under different storage conditions.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
const reference = JSON.parse(readFileSync(new URL("thread-reference.json", import.meta.url), "utf8"));
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const ps = command => execFileSync("pwsh", ["-NoProfile", "-Command", command], { encoding: "utf8" });
const places = { temp: tmpdir(), system: "C:\\exp-system", excluded: "C:\\exp-excluded" };
mkdirSync(places.system, { recursive: true });
mkdirSync(places.excluded, { recursive: true });
console.log(ps("Get-MpComputerStatus | Select-Object RealTimeProtectionEnabled, AMServiceEnabled, IsTamperProtected | Format-List | Out-String"));
console.log(ps(`try { Add-MpPreference -ExclusionPath '${places.excluded}'; 'excluded' } catch { $_.ToString() }`));
const repos = {};
for (const [key, place] of Object.entries(places)) {
  const root = mkdtempSync(join(place, "exp-"));
  const repo = join(root, "repo");
  git("clone", "--quiet", "--no-hardlinks", "--no-checkout", ".", repo);
  git("-C", repo, "checkout", "--quiet", "--detach", reference.fixture);
  repos[key] = { root, repo, times: [] };
}
let n = 0;
for (let i = 0; i < 16; i++) {
  for (const entry of Object.values(repos)) {
    const target = join(entry.root, `wt-${n++}`);
    const start = process.hrtime.bigint();
    git("-C", entry.repo, "-c", "checkout.workers=12", "worktree", "add", "--detach", "--quiet", target, "HEAD");
    entry.times.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
}
for (const [key, { times }] of Object.entries(repos)) {
  const sorted = [...times].sort((a, b) => a - b);
  console.log(`CHECKOUT ${key} median ${sorted[8].toFixed(0)} p95 ${sorted[15].toFixed(0)} all ${times.map(x => x.toFixed(0)).join(" ")}`);
}
