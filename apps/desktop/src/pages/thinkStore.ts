import { message } from "@/lib/utils";
import { answerCommand, sendCommand } from "@/lib/voiceCommands";
import type { PendingDecision } from "@/contracts/PendingDecision";
import type { ThinkContext } from "@/contracts/ThinkContext";
import type { ThinkReply } from "@/contracts/ThinkReply";
import type { ThreadHit } from "@/contracts/ThreadHit";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { read, write } from "./localDraft";

export interface ThinkDeps {
  rows: ThreadRow[];
  openId: string | null;
  ask(text: string, context: ThinkContext): Promise<ThinkReply>;
  forget(): Promise<void>;
  search(words: string): Promise<ThreadHit[]>;
  open(id: string): void;
  /** Puts the text in the new-thread form, where the user picks a project and sends. */
  compose(text: string): void;
  send(id: string, text: string): Promise<void>;
  answer(thread: string, card: string, answer: string): Promise<void>;
}

export type Question = { thread: string; title: string; card: PendingDecision };
/** The number stays with the draft while others come and go. */
export type Draft = { id: string; number: number; thread: string | null; text: string };
export type Said = { id: string; text: string; failed?: string };

export interface ThinkState {
  said: Said[];
  notes: { id: string; text: string }[];
  drafts: Draft[];
  /** Thread ids, and what they are the answer to. */
  found: { label: string; ids: string[] } | null;
  reply: string;
  error: string;
  waiting: number;
  /** An answer read back but not sent. It holds for the next utterance only. */
  picked: { card: string; answer: string } | null;
  /** The question on screen stays there when others arrive. */
  current: string | null;
  skipped: string[];
  answered: string[];
  /** Counts threads opened by voice, so the field takes the focus back. */
  opened: number;
}

const KEY = "harness.think";
const MOST_THREADS = 60;
const MOST_SAID = 6;
const newId = () => crypto.randomUUID();
export const cardKey = (thread: string, card: string) => `${thread}/${card}`;

function restore(): Pick<ThinkState, "notes" | "drafts"> {
  try {
    const saved = JSON.parse(read(KEY)) as Partial<ThinkState>;
    const texts = <T extends { id: string; text: string }>(items?: T[]) =>
      Array.isArray(items) ? items.filter(item => typeof item?.id === "string" && typeof item.text === "string") : [];
    return { notes: texts(saved.notes), drafts: texts(saved.drafts).map((draft, index) => ({ ...draft, number: index + 1 })) };
  } catch {
    return { notes: [], drafts: [] };
  }
}

export function questions(rows: ThreadRow[], state: ThinkState): Question[] {
  const all = rows.flatMap(row => (row.decisions ?? [])
    .filter(card => !card.reviewInThread && !state.answered.includes(cardKey(row.meta.id, card.id)))
    .map(card => ({ thread: row.meta.id, title: row.meta.title, card })));
  // Skipped questions come back last, in the order they were skipped.
  const place = (question: Question) => state.skipped.indexOf(cardKey(question.thread, question.card.id));
  const sorted = [...all].sort((a, b) => place(a) - place(b));
  const at = sorted.findIndex(question => cardKey(question.thread, question.card.id) === state.current);
  return at > 0 ? [sorted[at]!, ...sorted.slice(0, at), ...sorted.slice(at + 1)] : sorted;
}

export class ThinkStore {
  deps!: ThinkDeps;
  private state: ThinkState = {
    ...restore(), said: [], found: null, reply: "", error: "", waiting: 0, picked: null,
    current: null, skipped: [], answered: [], opened: 0,
  };
  private listeners = new Set<() => void>();
  private queue: Promise<void> = Promise.resolve();
  private round = 0;
  /** Ids of every draft made from speech, in order. */
  private made: string[] = [];
  private lastNumber = this.state.drafts.length;

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private set(patch: Partial<ThinkState>) {
    this.state = { ...this.state, ...patch };
    if (patch.notes || patch.drafts) {
      const { notes, drafts } = this.state;
      write(KEY, notes.length || drafts.length ? JSON.stringify({ notes, drafts }) : "");
    }
    for (const listener of this.listeners) listener();
  }

  /**
   * Everything said or typed comes here. Answers to a question never wait for the model.
   * `shown` is the question on screen when the user began, since it can change before the pause ends.
   */
  hear = (raw: string, shown?: string | null) => {
    const text = raw.trim();
    if (!text) return;
    const question = questions(this.deps.rows, this.state)[0] ?? null;
    const key = question && cardKey(question.thread, question.card.id);
    const picked = this.state.picked?.card === key ? this.state.picked?.answer ?? null : null;
    const command = answerCommand(text, question?.card ?? null, picked);
    this.set({ picked: null, reply: "", error: "", current: key });
    if (command && shown !== undefined && shown !== key) {
      this.set({ reply: "The question changed. Answer again." });
      return;
    }
    if (question && command) {
      if (command.kind === "pick" && !command.confirmed) this.pick(question, command.answer);
      else if (command.kind === "pick") void this.answer(question, command.answer);
      else if (command.kind === "confirm") void this.answer(question, picked!);
      else if (command.kind === "skip") this.skip(question);
      return;
    }
    const send = sendCommand(text);
    if (send?.kind === "send" && (this.state.drafts.length || this.state.waiting)) {
      this.sendSaid(send.draft);
      return;
    }
    const said = { id: newId(), text };
    this.set({ said: [...this.state.said, said].slice(-MOST_SAID) });
    this.enqueue(said);
  };

  retry = (said: Said) => {
    this.set({ said: this.state.said.map(item => item.id === said.id ? { id: said.id, text: said.text } : item) });
    this.enqueue(said);
  };

  private enqueue(said: Said) {
    const round = this.round;
    this.inTurn(async () => {
      try {
        const reply = await this.deps.ask(said.text, this.context());
        if (round === this.round) await this.act(reply, round);
      } catch (failure) {
        if (round !== this.round) return;
        this.set({ said: this.state.said.map(item => item.id === said.id ? { ...item, failed: message(failure) } : item) });
      }
    });
  }

  private inTurn(run: () => Promise<void> | void) {
    const round = this.round;
    this.set({ waiting: this.state.waiting + 1 });
    this.queue = this.queue.then(() => round === this.round ? run() : undefined).finally(() => { if (round === this.round) this.set({ waiting: this.state.waiting - 1 }); });
  }

  private context(): ThinkContext {
    const { rows, openId } = this.deps;
    const listed = rows.filter(row => row.meta.id === openId)
      .concat(rows.filter(row => row.meta.id !== openId)).slice(0, MOST_THREADS);
    return {
      threads: listed.map(({ meta, status }) => ({ id: meta.id, title: meta.title, status })),
      open: listed.some(row => row.meta.id === openId) ? openId : null,
      found: this.state.found?.ids ?? [],
      notes: this.state.notes.map(note => note.text),
    };
  }

  private async act(reply: ThinkReply, round: number) {
    this.set({
      reply: reply.reply,
      notes: [...this.state.notes, ...reply.notes.map(text => ({ id: newId(), text }))],
    });
    for (const action of reply.actions) {
      if (action.do === "draft") {
        const id = newId();
        this.made.push(id);
        this.keep({ id, number: 0, thread: action.thread, text: action.text });
      } else if (action.do === "open") {
        this.deps.open(action.thread);
        this.set({ opened: this.state.opened + 1 });
      } else if (action.do === "waiting") {
        const ids = this.deps.rows.filter(row => ["waiting", "blocked", "stuck"].includes(row.status)).map(row => row.meta.id);
        this.set({ found: { label: ids.length ? "Waiting for you" : "Nothing is waiting for you", ids } });
      } else {
        const ids = await this.look(action.words);
        if (round !== this.round) return;
        this.set({ found: { label: ids.length ? `Found for “${action.words}”` : `Nothing found for “${action.words}”`, ids } });
      }
    }
  }

  /** Threads that hold most of the words come first, and a title counts double. */
  private async look(words: string): Promise<string[]> {
    const terms = [...new Set(words.toLowerCase().split(/\s+/).filter(term => term.length > 2))].slice(0, 4);
    const score = new Map<string, number>();
    const add = (id: string, points: number) => score.set(id, (score.get(id) ?? 0) + points);
    const said = await Promise.all(terms.map(term => this.deps.search(term).catch(() => [])));
    for (const hits of said) for (const { id } of hits) add(id, 1);
    for (const { meta } of this.deps.rows)
      for (const term of terms) if (meta.title.toLowerCase().includes(term)) add(meta.id, 2);
    return this.deps.rows.map(row => row.meta.id).filter(id => score.has(id))
      .sort((a, b) => score.get(b)! - score.get(a)!).slice(0, 5);
  }

  /** Holds the question on screen in place while others arrive. */
  show = ({ thread, card }: Question) => {
    const key = cardKey(thread, card.id);
    if (this.state.current !== key) this.set({ current: key });
  };

  pick = ({ thread, card }: Question, answer: string) => {
    const key = cardKey(thread, card.id);
    this.set({ picked: { card: key, answer }, current: key, error: "" });
  };

  undo = () => this.set({ picked: null });

  skip = ({ thread, card }: Question) => {
    const key = cardKey(thread, card.id);
    this.set({ skipped: [...this.state.skipped.filter(item => item !== key), key], current: null, picked: null });
  };

  answer = async ({ thread, card }: Question, answer: string) => {
    const key = cardKey(thread, card.id);
    if (this.state.answered.includes(key)) return;
    this.set({ answered: [...this.state.answered, key], current: null, picked: null, error: "", reply: `Answered: ${answer}` });
    try {
      await this.deps.answer(thread, card.id, answer);
    } catch (failure) {
      this.set({ answered: this.state.answered.filter(item => item !== key), reply: "", error: message(failure) });
      // The words are not lost, unless the user has already picked something else.
      if (!this.state.picked) this.set({ picked: { card: key, answer }, current: key });
    }
  };

  private sendSaid(at: number | null) {
    const { drafts, waiting } = this.state;
    const which = () => this.set({ reply: this.state.drafts.length ? "Which draft? Say “skicka” and its number." : "There is no draft to send." });
    if (at !== null) {
      const draft = drafts.find(item => item.number === at + 1);
      if (draft) void this.send(draft);
      else which();
    } else if (!waiting) {
      if (drafts.length === 1) void this.send(drafts[0]!);
      else which();
    } else {
      // Said while earlier speech is being heard, so it means the draft that comes from it.
      const from = this.made.length;
      this.inTurn(() => {
        const fresh = this.state.drafts.filter(draft => this.made.indexOf(draft.id) >= from);
        if (fresh.length === 1) void this.send(fresh[0]!);
        else which();
      });
    }
  }

  private keep(draft: Draft) {
    const { drafts } = this.state;
    if (!drafts.length) this.lastNumber = 0;
    const free = draft.number > 0 && !drafts.some(item => item.number === draft.number);
    const number = free ? draft.number : this.lastNumber + 1;
    this.lastNumber = Math.max(this.lastNumber, number);
    this.set({ drafts: [...drafts, { ...draft, number }].sort((a, b) => a.number - b.number) });
  }

  send = async (draft: Draft) => {
    // Taken away first, so it cannot be sent twice.
    if (!draft.text.trim() || !this.state.drafts.some(item => item.id === draft.id)) return;
    this.discard(draft.id);
    this.set({ error: "", reply: draft.thread ? "Sent." : "Ready in the new thread form." });
    if (!draft.thread) {
      this.deps.compose(draft.text);
      this.set({ opened: this.state.opened + 1 });
      return;
    }
    try {
      await this.deps.send(draft.thread, draft.text);
    } catch (failure) {
      this.keep(draft);
      this.set({ reply: "", error: message(failure) });
    }
  };

  edit = (id: string, text: string) => this.set({ drafts: this.state.drafts.map(draft => draft.id === id ? { ...draft, text } : draft) });
  discard = (id: string) => this.set({ drafts: this.state.drafts.filter(draft => draft.id !== id) });
  removeNote = (id: string) => this.set({ notes: this.state.notes.filter(note => note.id !== id) });

  /** Starts over. Drafts stay until they are sent or discarded. */
  clear = () => {
    this.round++;
    this.set({ said: [], notes: [], found: null, reply: "", error: "", waiting: 0, picked: null });
    this.queue = this.deps.forget().catch(() => undefined);
  };
}
