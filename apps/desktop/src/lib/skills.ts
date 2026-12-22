/** A skill as the composer offers it. */
export interface SkillCommand {
  /** What to type after the slash: the skill's name, or its id when two skills share the name. */
  name: string;
  description: string;
  /** The plain name behind an id. */
  skill?: string;
}

/** Saving a skill grants a permission, so it only counts as the first word. */
export const SAVE = "save-skill";

/** The text cut into words that name a skill and the rest. Joined again it is the same text. */
export function splitSkills(text: string, known: { has(name: string): boolean }): { text: string; skill?: string }[] {
  const parts: { text: string; skill?: string }[] = [];
  let last = 0;
  // The core reads the same words: a slash after a space, and no other slash in the word.
  for (const match of text.matchAll(/(?<=^|\s)\/([\w:-]+)(?=[.,!?;:)]*(?:\s|$))/g)) {
    const skill = match[1]!.replace(/:+$/, "");
    if (!known.has(skill) || (skill === SAVE && match.index !== 0)) continue;
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    last = match.index + 1 + skill.length;
    parts.push({ text: text.slice(match.index, last), skill });
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

/** The unfinished `/word` the caret stands in. */
export function slashAt(text: string, caret: number): { start: number; query: string } | null {
  if (/^\S/.test(text.slice(caret))) return null;
  const match = /(?:^|\s)\/([\w:-]*)$/.exec(text.slice(0, caret));
  return match ? { start: caret - match[1]!.length - 1, query: match[1]!.toLowerCase() } : null;
}

/** What to say about a first word that looks like a skill but is not one Harness can use. */
export function skillProblem(text: string, commands: SkillCommand[]): string | null {
  const name = /^\/([\w:-]+)(?=\s|$)/.exec(text)?.[1];
  if (!name || !commands.length || commands.some((command) => command.name === name)) return null;
  return commands.some((command) => command.skill === name)
    ? `More than one skill is called /${name}. Choose one from the list.`
    : `/${name} is not a Harness skill. It goes to the agent as you wrote it.`;
}

/** The user asked for proof, so the thread has a reason to show it. */
export function asksForProof(items: { type: string; text?: string }[]): boolean {
  const proof = new Set(["proof", "global:proof"]);
  return items.some((item) => item.type === "user" && splitSkills(item.text ?? "", proof).some((part) => part.skill));
}
