import { message } from "@/lib/utils";
import { MICROPHONE_TAKEN, microphoneTaken } from "./microphoneLock";
import type { SwedishEngine } from "@/contracts/SwedishEngine";
import type { SpeechEvent } from "@/contracts/SpeechEvent";

export interface SpeechApi {
  /** Streaming engines are ready before capture and finalize their own sentences. */
  streaming?: boolean;
  available(): Promise<boolean>;
  start(language: string, words: string[], onEvent: (event: SpeechEvent) => void, engine?: SwedishEngine): Promise<void>;
  audio(pcm: ArrayBuffer): Promise<void>;
  stop(): Promise<void>;
  /** The window was closed to the tray. */
  onHidden(listener: () => void): () => void;
}

/** A source of 16 kHz mono samples. */
export type OpenMicrophone = (onSound: (pcm: ArrayBuffer) => void, onLost: () => void) => Promise<() => void>;

export interface ListeningState { on: boolean; phase: "off" | "loading" | "listening" | "finishing" | "restarting"; error: string }

/** The engine reports half a second of quiet. This much more ends a thought. */
const THOUGHT = 250;
/** Someone who keeps talking is heard in parts after this long. */
const KEEP_UP = 4000;
const FORGOTTEN = 5 * 60_000;
/** Whisper writes these when nobody speaks. */
const INVENTED = /^(?:undertext(?:er|ning)?\b.*|textning\b.*|svensktextning\.nu|tack för att (?:du|ni) (?:tittade|har tittat).*|thanks? (?:you )?for watching.*)$/iu;

/** Where the words go. A mark is what was on screen as someone began to speak. */
export interface Ear<Mark> {
  /** Words on screen stay when the microphone or the engine is lost. */
  keepsUnfinished?: boolean;
  begin(): Mark;
  /** False when the words from then are no longer wanted. */
  isCurrent(mark: Mark): boolean;
  isCommand(text: string): boolean;
  /** Words that may still change. */
  hearing(text: string): void;
  hear(text: string, began?: Mark, part?: boolean): void;
}

/** Turns what the microphone hears into thoughts for the ear. */
export class Listening<Mark> {
  private state: ListeningState = { on: false, phase: "off", error: "" };
  private listeners = new Set<() => void>();
  private close: (() => void) | null = null;
  private session = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastVoice = 0;
  private speaking = false;
  /** What was on screen as each utterance began. Its words come later, in the same order. */
  private begun: { began: Mark; fresh: boolean }[] = [];
  private sentences: string[] = [];
  private began: Mark | null = null;
  private since = 0;
  /** The beginning of this thought was already heard, so the rest of it is no command. */
  private split = false;
  /** Starts again when the last words of the session before are in. */
  private again: (() => void) | null = null;
  private line: Promise<unknown> = Promise.resolve();
  private tail = "";
  private pending = 0;
  private discarded = false;

  constructor(private store: Ear<Mark>, private speech: SpeechApi, private open: OpenMicrophone) {}

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private set(patch: Partial<ListeningState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  /** Whether something said has not been heard yet. */
  expecting = () => this.state.phase !== "off" && (this.speech.streaming || this.speaking || this.begun.length > 0 || this.sentences.length > 0);

  /** A second Send already took the draft including its provisional text. */
  discard = () => { this.discarded = true; };

  dismiss = () => this.set({ error: "" });

  toggle = (language: string, words: string[]) => this.state.on || this.again ? this.stop() : this.start(language, words);

  start = async (language: string, words: string[]) => {
    if (this.state.on) return;
    if (this.state.phase === "finishing") {
      this.again = () => void this.start(language, words);
      this.set({ phase: "restarting", error: "" });
    }
    if (this.again) return;
    // Starting the shared engine would end the session that has the microphone.
    if (microphoneTaken()) return this.set({ error: MICROPHONE_TAKEN });
    this.reset();
    this.discarded = false;
    const session = ++this.session;
    const mine = () => session === this.session;
    this.lastVoice = Date.now();
    this.set({ on: true, phase: "loading", error: "" });
    try {
      await this.inOrder(() => this.speech.start(language, words, event => { if (mine()) this.event(event); }));
    } catch (failure) {
      if (mine()) {
        if (this.speech.streaming) this.over(false, message(failure));
        else this.fail(message(failure));
      }
      return;
    }
    if (!this.speech.streaming) await this.capture(session);
  };

  private async capture(session: number) {
    const mine = () => session === this.session;
    if (!mine() || !this.state.on) return;
    try {
      const close = await this.open(pcm => { if (mine() && this.state.on) this.sound(pcm); }, () => { if (mine()) this.fail("The microphone was disconnected."); });
      if (!mine() || !this.state.on) return close();
      this.close = close;
      this.lastVoice = Date.now();
      if (this.speech.streaming) this.set({ phase: "listening" });
    } catch (failure) {
      if (mine()) this.fail(message(failure));
    }
  }

  /** The last words still arrive, and then the engine reports that it has stopped. */
  stop = () => {
    if (this.again) {
      this.again = null;
      this.set({ phase: "finishing" });
    }
    if (!this.state.on) return;
    const session = this.session;
    this.release();
    this.set({ on: false, phase: "finishing" });
    this.inOrder(() => this.speech.stop()).catch(failure => { if (session === this.session) this.fail(message(failure)); });
  };

  /** Calls to the backend may overtake each other, and sound must not. */
  private inOrder(call: () => Promise<void>): Promise<void> {
    const sent = this.line.then(call);
    this.line = sent.catch(() => undefined);
    return sent;
  }

  private release() {
    this.close?.();
    this.close = null;
  }

  private fail(error: string) {
    const tell = this.state.on;
    this.over(false, error);
    if (tell) this.inOrder(() => this.speech.stop()).catch(() => undefined);
  }

  /** The session has ended. Without all its words, what it did hear is not a command. */
  private over(whole: boolean, error: string) {
    this.release();
    this.flush(true, whole);
    if (!whole) this.keep();
    this.reset();
    this.session++;
    this.set({ on: false, phase: "off", error: error || this.state.error });
    const again = this.again;
    this.again = null;
    again?.();
  }

  private keep() {
    const began = this.speech.streaming ? this.began : this.begun.at(-1)?.began;
    if (!this.store.keepsUnfinished || !this.tail || began == null || !this.store.isCurrent(began)) return;
    const text = this.tail;
    this.tail = "";
    this.store.hearing("");
    this.store.hear(text, began, true);
  }

  private reset() {
    clearTimeout(this.timer);
    this.speaking = false;
    this.begun = [];
    this.sentences = [];
    this.began = null;
    this.tail = "";
    this.pending = 0;
    this.split = false;
    this.store.hearing("");
  }

  private sound(pcm: ArrayBuffer) {
    if (Date.now() - this.lastVoice > FORGOTTEN) {
      this.stop();
      this.set({ error: "The microphone went off after five quiet minutes." });
      return;
    }
    // A few packets may be on their way. More means the app cannot keep up.
    if (this.pending > 100) return this.fail("The speech engine fell behind.");
    const session = this.session;
    this.pending++;
    this.inOrder(() => this.speech.audio(pcm)).then(
      () => { if (session === this.session) this.pending--; },
      failure => { if (session === this.session && this.state.on) this.fail(message(failure)); },
    );
  }

  /** Drops what was said before the user started over. Its events still arrive, in order. */
  private forget() {
    const speaking = this.begun.at(-1);
    if (speaking && !this.store.isCurrent(speaking.began)) this.tail = "";
    if (this.began && !this.store.isCurrent(this.began)) {
      this.sentences = [];
      this.began = null;
    }
  }

  private event(event: SpeechEvent) {
    if (this.speech.streaming) {
      if (event.kind === "ready") return void this.capture(this.session);
      if (event.kind === "partial" || event.kind === "sentence") {
        if (this.discarded) return;
        this.lastVoice = Date.now();
        this.began ??= this.store.begin();
        const current = this.store.isCurrent(this.began);
        this.tail = event.kind === "partial" ? event.text : "";
        if (event.kind === "partial") {
          if (current) this.store.hearing(event.text);
        } else {
          if (current) {
            this.store.hearing("");
            this.store.hear(event.text, this.began);
          }
          this.began = null;
        }
        return;
      }
    }
    this.forget();
    switch (event.kind) {
      case "loading": if (this.state.on) this.set({ phase: "loading" }); return;
      case "ready": if (this.state.on) this.set({ phase: "listening" }); return;
      case "voice":
        if (event.on) {
          // Long speech is cut without a pause, and still began when it began.
          const longer = this.speaking ? this.begun.at(-1) : undefined;
          this.begun.push(longer ? { began: longer.began, fresh: false }
            // A thought begins after a real pause.
            : { began: this.store.begin(), fresh: Date.now() - this.lastVoice >= THOUGHT });
        }
        this.speaking = event.on;
        this.lastVoice = Date.now();
        break;
      case "partial": {
        const current = this.begun.at(-1);
        this.tail = current && this.store.isCurrent(current.began) ? event.text : "";
        break;
      }
      case "sentence": {
        const spoken = this.begun.shift();
        const text = event.text.trim();
        this.tail = "";
        if (spoken?.fresh && !this.sentences.length) this.split = false;
        if (spoken && this.store.isCurrent(spoken.began) && text && !INVENTED.test(text)) {
          if (!this.sentences.length) {
            this.since = Date.now();
            this.began = spoken.began;
          }
          this.sentences.push(text);
        }
        break;
      }
      case "stopped":
        // The backend also stops when the window is hidden, so the microphone may still be open.
        this.over(true, "");
        return;
      case "failed": this.fail(event.message); return;
    }
    this.show();
    this.flush(false);
  }

  private show() {
    this.store.hearing([...this.sentences, this.tail].filter(Boolean).join(" "));
  }

  /** Hears the sentences as one thought, when it is over. */
  private flush(now: boolean, whole = false) {
    clearTimeout(this.timer);
    this.forget();
    if (!this.sentences.length) return;
    const text = this.sentences.join(" ");
    const at = Date.now();
    // Quiet, and no words on their way.
    const left = this.speaking || this.begun.length ? Infinity : this.lastVoice + THOUGHT - at;
    // Fixed phrases always wait for that: "ja" may be the start of "ja, men vänta".
    const wait = this.store.isCommand(text) ? left : Math.min(left, this.since + KEEP_UP - at);
    if (!now && wait > 0) {
      if (wait < Infinity) this.timer = setTimeout(() => this.flush(false), wait);
      return;
    }
    const began = this.began ?? undefined;
    const paused = whole || left <= 0;
    const part = this.split || !paused;
    this.split = !paused;
    this.sentences = [];
    this.began = null;
    this.show();
    this.store.hear(text, began, part);
  }
}