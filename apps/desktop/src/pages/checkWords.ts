import type { CheckId } from "../contracts/CheckId";
import type { CheckResult } from "../contracts/CheckResult";
import type { ProviderReport } from "../contracts/ProviderReport";
import { providerName } from "@/lib/utils";

/** What one provider check means for the user. Saved reports keep an older title, so the id decides. */
interface Words {
  /** The same as `CheckId::title` in crates/contracts/src/probe.rs, which `harness probe` prints. */
  title: string;
  /** What the check tries, for the full list. */
  about: string;
  /** The headline, consequence and next step when the check did not pass. */
  problem(name: string): string;
  means(name: string): string;
  next(name: string): string;
}

const AGAIN = "choose Test connection again";
const antigravity = "In Antigravity, open /permissions and make sure nothing is approved automatically.";

export const CHECKS: Record<CheckId, Words> = {
  start: {
    title: "Starts",
    about: "Harness can start it on this computer.",
    problem: (name) => `${name} did not start`,
    means: (name) => `You cannot use ${name} until it starts.`,
    next: (name) => `Check that ${name} is installed and up to date, then ${AGAIN}.`,
  },
  prompt: {
    title: "Answers a message",
    about: "It answers a short test message.",
    problem: (name) => `${name} did not answer the test message as expected`,
    means: (name) => `Threads with ${name} may fail or stop early.`,
    next: () => `Check that you are signed in and have usage left, then ${AGAIN}.`,
  },
  usage: {
    title: "Reports how much it used",
    about: "It tells Harness how much each reply used.",
    problem: () => "Usage is not reported",
    means: (name) => `Harness cannot show how much each reply from ${name} uses. The rest still works.`,
    next: (name) => `You can keep using it. Update ${name} if you want usage figures.`,
  },
  write: {
    title: "Can change files",
    about: "It can write a file when Harness allows it.",
    problem: (name) => `${name} could not change a file`,
    means: (name) => `${name} may not be able to do work that edits your files.`,
    next: (name) => `Check that ${name}'s own settings let it edit files, then ${AGAIN}.`,
  },
  readOnly: {
    title: "Leaves files alone in read-only mode",
    about: "It leaves files alone when it should only read.",
    problem: (name) => `${name} may change files in read-only mode`,
    means: (name) => `The test could not confirm that ${name} leaves your files alone when it should only read.`,
    next: (name) => `Do not rely on read-only mode with ${name}. Update it, then ${AGAIN}.`,
  },
  cancel: {
    title: "Stops when you ask",
    about: "It stops in the middle of a reply.",
    problem: (name) => `${name} did not stop when asked`,
    means: () => "Stop may take a while or have no effect on a running reply.",
    next: (name) => `If a thread will not stop, end ${name} under Settings → System. Then ${AGAIN}.`,
  },
  resume: {
    title: "Continues after a restart",
    about: "It remembers the conversation after it restarts.",
    problem: (name) => `${name} did not pick up a conversation after a restart`,
    means: (name) => `${name} may lose what was said earlier in a thread when it or Harness restarts.`,
    next: (name) => `Close other apps that use ${name}, then ${AGAIN}.`,
  },
  gateRefusedWrite: {
    title: "Harness can stop it from changing files",
    about: "A change that Harness refuses is not made.",
    problem: (name) => `${name} is not used, because it could change files without asking you`,
    means: (name) => `The test could not show that Harness can stop ${name} from writing to your files. Threads with it start again when the test passes.`,
    next: (name) => `Check that ${name}'s own settings do not approve changes automatically, and update it. Then ${AGAIN}.`,
  },
  mcpTool: {
    title: "Can use Harness's tools",
    about: "It can use the tools Harness gives it, for example to ask you a question.",
    problem: (name) => `${name} could not use Harness's tools`,
    means: (name) => `${name} needs them to ask you questions and share work. Until this test passes, Harness does not start work with ${name}.`,
    next: (name) => `Check that ${name}'s own settings allow MCP tools, then ${AGAIN}.`,
  },
  steering: {
    title: "Takes a message while it works",
    about: "It takes in a message you send while it works.",
    problem: (name) => `${name} did not take a message while it worked`,
    means: () => "Messages you send during a reply wait until the reply is done.",
    next: (name) => `You can keep using it. Update ${name} to try again.`,
  },
};

const GEMINI_NEXT: CheckId[] = ["gateRefusedWrite", "readOnly", "mcpTool"];

export interface Problem {
  id: string;
  title: string;
  means: string;
  next: string | null;
  /** What the test recorded, word for word. */
  detail: string;
  /** Harness may not be able to protect the user's files. */
  unsafe: boolean;
}

const UNSAFE: CheckId[] = ["gateRefusedWrite", "readOnly"];

function explain(check: CheckResult, report: ProviderReport): Problem {
  const words = CHECKS[check.id];
  const name = providerName(report.provider);
  const unsafe = UNSAFE.includes(check.id);
  const base = { id: check.id, unsafe, detail: check.detail };
  if (check.status === "error") {
    // The test broke here, so the answer is unknown. The report's own line also holds the program's output.
    const detail = report.status === "error" && report.statusDetail.includes(check.detail) ? report.statusDetail : check.detail;
    return {
      ...base, detail,
      title: check.id === "start" ? words.problem(name) : `The test stopped at “${words.title}”`,
      means: check.id === "start" ? words.means(name)
        : `Harness could not finish the test${unsafe ? `, so ${name} may change files without asking you` : ""}. Until a full test passes, Harness does not start work with ${name}.`,
      next: check.id === "start" ? words.next(name) : `Check your connection and that ${name} is signed in and up to date, then ${AGAIN}.`,
    };
  }
  const next = report.provider === "gemini" && GEMINI_NEXT.includes(check.id) ? `${antigravity} Then ${AGAIN}.` : words.next(name);
  return { ...base, title: words.problem(name), means: words.means(name), next };
}

/** What went wrong, what could touch the user's files first. Checks a provider does not offer are not problems. */
export function problemsIn(report: ProviderReport): Problem[] {
  const signedOut = report.status === "notSignedIn";
  const failed = report.checks
    // Signed out, the check that stopped only repeats that.
    .filter((check) => check.status === "fail" || (check.status === "error" && !signedOut))
    .map((check) => explain(check, report))
    .sort((a, b) => Number(b.unsafe) - Number(a.unsafe));
  if (report.status === "ready" || !report.statusDetail || (failed.length > 0 && !signedOut)) return failed;
  const name = providerName(report.provider);
  const stopped = signedOut ? report.checks.find((check) => check.status === "error") : undefined;
  return [{
    id: "status",
    title: signedOut ? `${name} is not signed in` : `Harness cannot use ${name} yet`,
    // These lines are written for the user: how to sign in, or which version to install.
    means: report.statusDetail,
    next: signedOut && report.provider !== "gemini" ? `Then ${AGAIN}.` : null,
    detail: stopped?.detail ?? "",
    unsafe: false,
  }, ...failed];
}

/** How to get a provider that is not there. */
export function installHelp(report: ProviderReport): { help: string; detail: string | null } {
  const command = /^`(.+)` was not found on PATH$/.exec(report.statusDetail)?.[1];
  // Harness's own instructions already say what to do.
  if (!command) return { help: report.statusDetail, detail: null };
  const name = providerName(report.provider);
  const after = "Restart Harness and choose Check again.";
  return {
    help: /^(npx|node)(\.cmd|\.exe)?$/.test(command)
      ? `Harness needs Node.js to run ${name}, and could not find it. Install Node.js from nodejs.org. ${after}`
      : `Harness could not find the program for ${name}. Install it and check that ${command} runs in a new terminal window. ${after}`,
    detail: report.statusDetail,
  };
}

const STEPS: [RegExp, CheckId][] = [
  [/^prompt$/, "prompt"], [/^MCP tool$/, "mcpTool"], [/^write mode$/, "write"], [/^read-only mode$/, "readOnly"],
  [/^gate-refused write$/, "gateRefusedWrite"], [/^cancel$/, "cancel"], [/^restart and resume$/, "resume"],
];

/** What a running test does now. Its log also has process figures, which say nothing here. */
export function progressWords(lines: string[]): string {
  const line = lines.filter((text) => !/^[^:]+: pid \d+,/.test(text)).at(-1);
  if (!line) return "Starting…";
  const [, provider, step] = /^([^:]+): (.+)$/.exec(line) ?? [];
  if (!provider || !step) return line;
  if (step.startsWith("starting ")) return `Starting ${providerName(provider)}…`;
  const id = STEPS.find(([pattern]) => pattern.test(step))?.[1];
  return id ? `Testing ${providerName(provider)}: ${CHECKS[id].title}` : line;
}
