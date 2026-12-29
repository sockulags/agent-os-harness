import type { QuestionSet } from "@/contracts/QuestionSet";

/** What is chosen or written so far, by question. What is written goes before what was pressed. */
export interface SetProgress { at: number; picked: (string | null)[]; written: string[] }

/** Kept outside the card, which folds away when it is put off and shows both in the thread and in its project. */
const begun = new Map<string, SetProgress>();

export const progressOf = (card: string, set: QuestionSet): SetProgress =>
  begun.get(card) ?? { at: 0, picked: set.questions.map(() => null), written: set.questions.map(() => "") };

export const keepProgress = (card: string, progress: SetProgress) => { begun.set(card, progress); };

export const valueOf = ({ picked, written }: SetProgress, index: number) => written[index]?.trim() || picked[index] || null;

export const answeredCount = (card: string, set: QuestionSet) => {
  const progress = progressOf(card, set);
  return set.questions.filter((_, index) => valueOf(progress, index) !== null).length;
};

/** One answer for the whole card, each question above its own, so that the agent reads them together. */
export const joinAnswers = (set: QuestionSet, answers: string[]) =>
  set.questions.map(({ question }, index) => `${question}\n${answers[index] ?? ""}`).join("\n\n");

/** The answers in a joined one. Null when it was given some other way. */
export function splitAnswers({ questions }: QuestionSet, joined: string): string[] | null {
  const answers: string[] = [];
  let rest = joined;
  for (const [index, { question }] of questions.entries()) {
    if (!rest.startsWith(`${question}\n`)) return null;
    rest = rest.slice(question.length + 1);
    const next = questions[index + 1];
    const end = next ? rest.indexOf(`\n\n${next.question}\n`) : rest.length;
    if (end < 0) return null;
    answers.push(rest.slice(0, end));
    rest = rest.slice(end + 2);
  }
  return answers;
}
