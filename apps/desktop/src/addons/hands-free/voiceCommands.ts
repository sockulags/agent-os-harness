import type { PendingDecision } from "@/contracts/PendingDecision";

/** Fixed phrases, as in pick-by-voice: the whole utterance must match, and no model is asked. */
export type VoiceCommand =
  | { kind: "pick"; answer: string; confirmed: boolean }
  | { kind: "confirm" }
  | { kind: "undo" }
  | { kind: "skip" }
  | { kind: "send"; draft: number | null };

const NUMBERS = [
  ["1", "ett", "en", "etta", "ettan", "första", "one", "first"],
  ["2", "två", "tvåa", "tvåan", "andra", "two", "second"],
  ["3", "tre", "trea", "trean", "tredje", "three", "third"],
  ["4", "fyra", "fyran", "fjärde", "four", "fourth"],
  ["5", "fem", "femma", "femman", "femte", "five", "fifth"],
  ["6", "sex", "sexa", "sexan", "sjätte", "six", "sixth"],
  ["7", "sju", "sjua", "sjuan", "sjunde", "seven", "seventh"],
  ["8", "åtta", "åttan", "åttonde", "eight", "eighth"],
  ["9", "nio", "nia", "nian", "nionde", "nine", "ninth"],
];
const YES = ["ja", "japp", "jajamän", "yes", "yep", "bekräfta", "confirm", "kör", "stämmer", "det stämmer", "skicka", "sänd", "send"];
const UNDO = ["nej", "no", "ångra", "undo", "fel", "avbryt", "cancel"];
const SKIP = ["nästa", "nästa fråga", "hoppa över", "senare", "next", "skip", "later"];
const RECOMMENDED = ["rekommenderat", "rekommenderad", "det rekommenderade", "den rekommenderade", "recommended", "the recommended one"];
const SEND = /^(?:skicka|sänd|send)(?: (?:det|den|utkastet|utkast|it|the draft|draft))?(?: (.+))?$/;

const WAIT = ["vänta", "stopp", "stoppa", "wait", "stop", "hold", ...UNDO];

/** Words that begin so take back what is about to be sent, whatever follows them. */
export const isWait = (said: string) => WAIT.some(word => (plain(said) + " ").startsWith(word + " "));

/** A bare yes or no. Without something read back it answers nothing. */
export function isReply(said: string): boolean {
  const words = plain(said);
  return YES.includes(words) || UNDO.includes(words);
}

/** Dictation adds capitals and punctuation. */
export function plain(text: string): string {
  return text.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function number(words: string): number | null {
  const word = words.replace(/^(?:alternativ|nummer|svar|svara|välj|option|number|answer|choose) /, "").replace(/^(?:den|det|the) /, "");
  const at = NUMBERS.findIndex(names => names.includes(word));
  return at < 0 ? null : at;
}

function option(words: string, question: PendingDecision): string | null {
  const named = question.options.find(known => plain(known) === words);
  if (named) return named;
  if (RECOMMENDED.includes(words)) return question.recommended;
  const at = number(words);
  return at === null ? null : question.options[at] ?? null;
}

export const byVoice = (question: PendingDecision) => !question.reviewInThread && !question.set;

/** An answer to a card that takes only a click. No model should make something else of it. */
export const meantByHand = (said: string, question: PendingDecision) => !byVoice(question)
  && (isReply(said) || answerCommand(said, { ...question, reviewInThread: false, set: undefined }, null) !== null);

export function answerCommand(said: string, question: PendingDecision | null, picked: string | null): VoiceCommand | null {
  if (!question) return null;
  const words = plain(said);
  if (!words) return null;
  // Permissions, plans and several questions on one card are answered by hand.
  if (!byVoice(question)) return SKIP.includes(words) ? { kind: "skip" } : null;
  if (picked !== null && YES.includes(words)) return { kind: "confirm" };
  if (picked !== null && UNDO.includes(words)) return { kind: "undo" };
  const direct = option(words, question);
  if (direct !== null) return { kind: "pick", answer: direct, confirmed: false };
  const last = words.lastIndexOf(" ");
  if (last > 0 && YES.includes(words.slice(last + 1))) {
    const answer = option(words.slice(0, last), question);
    if (answer !== null) return { kind: "pick", answer, confirmed: true };
  }
  if (SKIP.includes(words)) return { kind: "skip" };
  // Free text is read back too, exactly as it was heard.
  const free = /^\s*(?:svara|svar|answer)\b[\s:,.]*(.+)$/isu.exec(said)?.[1]?.trim();
  return free && (!question.options.length || number(words) === null) ? { kind: "pick", answer: free, confirmed: false } : null;
}

export function sendCommand(said: string): VoiceCommand | null {
  const match = SEND.exec(plain(said));
  if (!match) return null;
  if (!match[1]) return { kind: "send", draft: null };
  const draft = number(match[1]);
  return draft === null ? null : { kind: "send", draft };
}
