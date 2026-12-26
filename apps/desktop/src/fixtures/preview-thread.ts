import type { ProjectGit } from "../contracts/ProjectGit";
import type { ThreadItem } from "../contracts/ThreadItem";
import { SAMPLE_THREAD as SAMPLE } from "./sample-thread";

/** What an agent of today does: the steps of older runs are only left in the tests. */
const today = (item: ThreadItem): ThreadItem[] =>
  item.type === "stage" || item.type === "activity" && item.steps.some(({ type }) => type === "harnessTool") ? []
    : item.type === "gate" ? [{ ...item, subject: "rm -rf dist node_modules", reason: "Deleting whole folders is set to Refuse under Settings → Permissions." }]
    : item.type === "turn" ? [{ ...item, items: item.items.flatMap(today) }]
    : [item];

export const SAMPLE_THREAD = { ...SAMPLE, items: SAMPLE.items.flatMap(today) };

const PULLS = {
  "shop-api": { number: 42, title: "Accept discount codes", branch: "codes", blocked: null, checks: ["Windows · SUCCESS", "Linux · SUCCESS"],
    body: "Checks a code and returns the new total. An expired code says when it ended." },
  "shop-web": { number: 17, title: "Show what a code took off the total", branch: "code-total", blocked: "Checks failed", checks: ["Windows · SUCCESS", "Linux · FAILURE"],
    body: "The total shows the price before and after the code." },
};

/** The pull request in the folder of one of the project's threads. */
export function projectPull(folder: string | null | undefined): ProjectGit | null {
  const name = folder?.split("\\").at(-1);
  const pull = name === "shop-api" || name === "shop-web" ? PULLS[name] : null;
  return pull && { repository: `studio/${name}`, branch: "main", pulls: [{ ...pull, head: "b".repeat(40), base: "main", fork: false, dependsOn: null, issues: [] }] };
}
