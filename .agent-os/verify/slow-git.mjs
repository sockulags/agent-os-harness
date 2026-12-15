// Diagnostic only: print slow Git processes from a GIT_TRACE2_PERF directory.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const dir = process.argv[2];
const cols = line => line.split("|").map(s => s.trim());
let count = 0;
for (const name of readdirSync(dir).sort()) {
  const lines = readFileSync(join(dir, name), "utf8").split(/\r?\n/);
  const exit = lines.map(cols).find(c => c[3] === "atexit");
  const total = exit ? Number(exit[5]) : NaN;
  const start = lines.map(cols).find(c => c[3] === "start");
  count++;
  if (!(total > 0.3)) continue;
  console.log(`== ${name} total ${total} ${start?.[8] ?? ""}`);
  for (const line of lines) {
    const c = cols(line);
    if ((c[3] === "region_leave" && Number(c[6]) > 0.03) || c[3] === "child_exit" || c[3] === "child_start")
      console.log("  ", c[3], c[5], c[6], c[7], c[8]);
  }
}
console.log("git processes", count);
