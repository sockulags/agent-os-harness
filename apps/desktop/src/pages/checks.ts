import type { OpenPull } from "../contracts/OpenPull";

/** Something in it failed, so it cannot go on by itself. */
export const needsWork = ({ blocked }: Pick<OpenPull, "blocked">) => blocked === "Checks failed" || blocked === "Merge conflicts";

/** "Windows · SUCCESS", as GitHub says it, in words. */
export function checkWords(check: string) {
  const at = check.lastIndexOf(" · ");
  const [name, said] = at < 0 ? [check, ""] : [check.slice(0, at), check.slice(at + 3)];
  if (/^(SUCCESS|NEUTRAL|SKIPPED)$/i.test(said)) return { name, state: /skipped/i.test(said) ? "skipped" : "passed", tone: "bg-emerald-600 dark:bg-emerald-400" };
  if (/^(FAILURE|ERROR|TIMED_OUT|CANCELLED|ACTION_REQUIRED|STARTUP_FAILURE)$/i.test(said)) return { name, state: /^FAILURE$/i.test(said) ? "failed" : said.toLowerCase().replaceAll("_", " "), tone: "bg-red-500", failed: true };
  return { name, state: said.toLowerCase().replaceAll("_", " "), tone: "bg-foreground/40" };
}

/** What the checks said, before a merge. Says that they passed only when every one did. */
export function checksSaid(checks: string[]) {
  const states = checks.map((check) => checkWords(check).state).filter((state) => state !== "skipped");
  if (!states.length) return "";
  const passed = states.filter((state) => state === "passed").length;
  if (passed < states.length) return ` ${passed} of ${states.length} checks have passed.`;
  return passed === 1 ? " The check has passed." : ` All ${passed} checks have passed.`;
}
