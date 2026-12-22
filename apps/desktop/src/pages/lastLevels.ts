import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import { read, write } from "./localDraft";

const KEY = "harness.reasoning";

/** The reasoning level last picked for each provider; a new thread starts on it. */
export function lastLevels(): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(read(KEY) || "{}");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return {};
  }
}

export function rememberLevel(provider: string, level: string): Record<string, string> {
  const levels = { ...lastLevels(), [provider]: level };
  write(KEY, JSON.stringify(levels));
  return levels;
}

/** The remembered level, unless the provider has stopped offering it. */
export function offeredLevel(choice: MainAgentChoice | null, levels: Record<string, string>): string | null {
  const level = choice && levels[choice.provider];
  return level && choice.thoughtLevels.some((option) => option.id === level) ? level : null;
}
