import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { availableParallelism, release, tmpdir } from "node:os";
import { compare, summary } from "./thread-limits.mjs";

const reference = JSON.parse(await readFile(new URL("thread-reference.json", import.meta.url), "utf8"));
const run = (tool, args, env = process.env) => execFileSync(tool, args, { encoding: "utf8", env, timeout: 600000 });
const fixture = await mkdtemp(join(tmpdir(), "harness-reference-"));
let output;
try {
  run("git", ["clone", "--local", "--no-hardlinks", "--quiet", "--no-checkout", ".", fixture]);
  run("git", ["-C", fixture, "checkout", "--quiet", "--detach", reference.fixture]);
  const binary = process.argv[2];
  const launch = name => {
    const flags = ["--ignored", "--nocapture"];
    const env = { ...process.env, STUDY_FIXTURE: fixture };
    return binary ? run(binary, [name, ...flags], env) : run("cargo", ["test", name, "--", ...flags], env);
  };
  output = launch("isolated_thread_latency") + launch("prepared_checkout_latency");
} finally {
  await rm(fixture, { recursive: true, force: true });
}
const samples = { workspace: [], parallel: [], prepared: [] };
const preparation = [];
const floor = [];
for (const line of output.split(/\r?\n/)) {
  const git = /^FLOOR (\d+) (\S+)$/.exec(line);
  if (git && Number(git[1]) >= 3) floor.push(Number(git[2]));
  const match = /^WORKSPACE (1|3) (\d+) (\S+)$/.exec(line);
  if (match && Number(match[2]) >= 3)
    samples[match[1] === "1" ? "workspace" : "parallel"].push(Number(match[3]));
  const warm = /^PREPARED (\d+) (\S+) (\S+)$/.exec(line);
  if (warm && Number(warm[1]) >= 3) {
    preparation.push(Number(warm[2]));
    samples.prepared.push(Number(warm[3]));
  }
}
// CI measures the browser on a separate runner in the same workflow run.
const browser = process.argv[3]
  ? JSON.parse(await readFile(process.argv[3], "utf8"))
  : await (await import("./thread-browser.mjs")).measure();
for (const [flow, values] of Object.entries(browser)) {
  if (flow in samples) throw new Error("Duplicate timing flow: " + flow);
  samples[flow] = values;
}
const floors = { workspace: { samples: floor, margin: reference.gitFloorMarginMs } };
const results = compare({ ...reference.samples, prepared: reference.samples.workspace }, samples, floors);
const combined = preparation.map((ms, i) => ms + samples.prepared[i]);
console.log("Before send", summary(preparation), "Including preparation", summary(combined));
await mkdir("target", { recursive: true });
await writeFile("target/thread-performance.json", JSON.stringify({
  revision: run("git", ["rev-parse", "HEAD"]).trim(), dirty: !!run("git", ["status", "--porcelain"]).trim(),
  environment: {
    os: process.platform, release: release(), parallelism: availableParallelism(),
    git: run("git", ["--version"]).trim(), rust: process.argv[2] ? process.env.HARNESS_TEST_RUSTC ?? null : run("rustc", ["--version"]).trim(),
    node: process.version,
  },
  browserRunner: process.argv[3] ? "separate" : "local",
  reference: reference.revision, samples, floor, results, preparation, combined,
}, null, 2));
console.table(results.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) =>
  [key, typeof value === "number" ? value.toFixed(2) : value]))));
for (const row of results.filter(row => row.referenceOutcome === "over" && row.outcome !== "over")) {
  console.warn("Above fixed T3 Code reference, within same-host Git limit", row.flow, "median", row.median, "p95", row.p95);
}
const over = results.filter(row => row.blocking && row.outcome === "over");
for (const row of results.filter(row => !row.blocking && row.outcome === "over")) {
  console.warn("Above T3 Code reference (advisory)", row.flow, "median", row.median, "p95", row.p95);
}
if (over.length) {
  console.error("Above blocking performance limit", over.map(row => row.flow).join(", "));
  process.exitCode = 1;
}
