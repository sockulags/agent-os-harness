import { createContext, useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { IconMicrophone, IconX } from "@tabler/icons-react";

import type { Api } from "@/api";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DictatedText, type Spoken } from "./dictatedText";
import { Listening, type SpeechApi } from "./listening";
import { openMicrophone } from "./microphone";

interface Source { speech: SpeechApi; language: string; words(): string[] }

/** The speech engine for the message fields, or null while dictation is off in Settings. */
export const DictationSource = createContext<Source | null>(null);

/** Names the engine should spell right. */
export const namesToSpell = (folders: string[], skills: { name: string }[], threads: { meta: { title: string } }[]) => [
  "Squad", ...folders.map(folder => folder.split(/[\\/]/).pop() ?? ""), ...skills.map(skill => skill.name),
  ...threads.slice(0, 10).map(row => row.meta.title),
];

/** Reads the setting at the start, and again when `settled` says that the settings dialog has closed. */
export function useDictationSource(api: Api, words: string[], settled: boolean): Source | null {
  const [language, setLanguage] = useState<string | null>(null);
  const latest = useRef(words);
  useLayoutEffect(() => { latest.current = words; });
  const { speech } = api;
  useEffect(() => {
    if (!speech || !settled) return;
    let current = true;
    api.settingsPage().then(({ values }) => {
      const value = (key: string) => values.find(setting => setting.key === key)?.value;
      if (current) setLanguage(value("dictation.enabled") === "true" ? value("dictation.language") === '"en"' ? "en" : "sv" : null);
    }, () => undefined);
    return () => { current = false; };
  }, [api, speech, settled]);
  return useMemo(() => speech && language ? { speech, language, words: () => latest.current } : null, [speech, language]);
}

const OFF = { on: false, phase: "off", error: "" } as const;
const none = () => () => undefined;

/** How loud a packet is, from 0 to 1 as speech goes. */
function loudness(pcm: ArrayBuffer) {
  const samples = new Int16Array(pcm);
  let sum = 0;
  for (const sample of samples) sum += (sample / 32768) ** 2;
  return Math.min(1, Math.sqrt(sum / Math.max(1, samples.length)) * 8);
}

/** Speech into a message field. `send` waits for the words that are still on their way. */
export function useDictation<Args extends unknown[]>(value: string, setValue: (text: string) => void, field: RefObject<HTMLTextAreaElement | null>, send: (...args: Args) => void) {
  const source = useContext(DictationSource);
  const button = useRef<HTMLButtonElement>(null);
  /** Where the caret goes when the new text is in the field. */
  const caret = useRef<number | null>(null);
  const waiting = useRef<Args | null>(null);
  const [spoken, setSpoken] = useState<Spoken | null>(null);
  const set = useRef(setValue);
  useLayoutEffect(() => { set.current = setValue; });
  const [text] = useState((): DictatedText => new DictatedText(value, {
    selection: () => {
      const at = caret.current;
      const input = field.current;
      return at !== null || !input ? [at ?? 0, at ?? 0] : [input.selectionStart, input.selectionEnd];
    },
    write: (next, at) => {
      caret.current = at;
      set.current(next);
      setSpoken(text.spoken());
    },
  }));
  const [mic, setMic] = useState<Listening<number> | null>(null);
  const speech = source?.speech;
  useEffect(() => {
    if (!speech) return;
    const made = new Listening<number>(text, speech, (onSound, onLost) => openMicrophone(pcm => {
      button.current?.style.setProperty("--level", loudness(pcm).toFixed(2));
      onSound(pcm);
    }, onLost));
    setMic(made);
    const unhide = speech.onHidden(made.stop);
    return () => {
      unhide();
      text.drop();
      made.stop();
      setMic(null);
    };
  }, [speech, text]);
  const state = useSyncExternalStore(mic?.subscribe ?? none, mic?.snapshot ?? (() => OFF));

  // A write that leaves the text as it was still moves the caret, so `spoken` is here too.
  useLayoutEffect(() => {
    if (value !== text.value) {
      // Sent, or filled by something else.
      if (value) text.edited(value);
      else {
        text.drop();
        mic?.stop();
      }
      setSpoken(text.spoken());
      caret.current = null;
      return;
    }
    const at = caret.current;
    const input = field.current;
    if (at === null || !input || input.value !== value) return;
    caret.current = null;
    input.setSelectionRange(at, at);
    if (at === value.length) input.scrollTop = input.scrollHeight;
  }, [value, spoken, text, field, mic]);
  useEffect(() => {
    if (!waiting.current || state.phase !== "off" || value !== text.value) return;
    const args = waiting.current;
    waiting.current = null;
    // Words may be missing after a failure, so the user looks first.
    if (!state.error) send(...args);
  });

  const toggle = () => {
    if (!mic || !source) return;
    const input = field.current;
    if (!mic.snapshot().on && input && document.activeElement !== input) {
      input.focus();
      input.setSelectionRange(value.length, value.length);
    }
    waiting.current = null;
    void mic.toggle(source.language, source.words());
  };
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "d" || event.repeat) return;
    if (!field.current?.checkVisibility() || document.querySelector('[role="dialog"],dialog:modal')) return;
    event.preventDefault();
    toggle();
  });
  const usable = mic !== null;
  useEffect(() => {
    if (!usable) return;
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [usable]);

  return {
    usable, button, toggle, ...state,
    dismiss: () => mic?.dismiss(),
    spoken: spoken?.value === value ? spoken : null,
    hint: state.phase === "loading" ? "Loading the speech model. You can start talking." : state.phase === "listening" ? "Listening…" : undefined,
    /** The user typed. */
    edited: (next: string) => {
      waiting.current = null;
      caret.current = null;
      text.edited(next);
      setSpoken(text.spoken());
    },
    send: (...args: Args) => {
      // A second press sends what is on screen.
      if (!waiting.current && mic?.expecting()) {
        waiting.current = args;
        mic.stop();
        return;
      }
      waiting.current = null;
      send(...args);
    },
  };
}
export type Dictation = Pick<ReturnType<typeof useDictation>, "usable" | "button" | "toggle" | "on" | "phase" | "error" | "dismiss" | "spoken" | "hint" | "edited">;

export function DictateButton({ dictation }: { dictation: Dictation }) {
  const { usable, button, toggle, on, phase, error, dismiss } = dictation;
  if (!usable) return null;
  const busy = phase === "loading" || phase === "finishing" || phase === "restarting";
  return <>
    <Button ref={button} type="button" size="icon-sm" variant="ghost" aria-label="Dictate" aria-pressed={on} title={(on ? "Stop dictating" : "Dictate") + " (Ctrl+D)"}
      // The caret stays where the words should go.
      onMouseDown={event => event.preventDefault()} onClick={toggle}
      className={cn("relative rounded-full pointer-coarse:size-10", on ? "text-primary before:absolute before:inset-0 before:scale-[calc(0.8+var(--level,0)*0.55)] before:rounded-full before:bg-primary/20 before:transition-transform before:duration-150" : "text-muted-foreground")}>
      <IconMicrophone className={cn("relative", busy && "motion-safe:animate-pulse")} />
    </Button>
    <span role="status" className="sr-only">{phase === "loading" ? "Loading the speech model" : phase === "listening" ? "Listening" : phase === "finishing" ? "Writing the last words" : ""}</span>
    {error && (
      <div role="alert" className="absolute right-0 bottom-full z-20 mb-2 flex max-w-full items-start gap-2 rounded-xl bg-popover py-2 pr-2 pl-3 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10">
        <span className="min-w-0 wrap-anywhere">{error}</span>
        <button type="button" aria-label="Close" className="rounded p-0.5 text-muted-foreground hover:text-foreground" onClick={dismiss}><IconX className="size-4" /></button>
      </div>
    )}
  </>;
}

/** New words come in one after the other over this long. The engine sends the next ones about then. */
const SPREAD = 600;
const STEP = 90;

/** The dictated words, painted under the field, since a textarea cannot fade in a word. */
export function SpokenWords({ text, heard }: { text: string; heard: number }) {
  const words = [...text.matchAll(/\S+\s*/g)];
  const [seen, see] = useState({ count: 0, before: 0 });
  if (words.length !== seen.count) see({ count: words.length, before: Math.min(seen.count, words.length) });
  const step = Math.min(STEP, SPREAD / Math.max(1, words.length - seen.before));
  return words.map((word, index) => <Word key={index} text={word[0]} open={word.index >= heard} delay={Math.max(0, index - seen.before) * step} />);
}

function Word({ text, open, delay }: { text: string; open: boolean; delay: number }) {
  // A new delay would start the word over.
  const [first] = useState(delay);
  return <span className={cn("spoken-word", open && "text-muted-foreground")} style={{ animationDelay: `${first}ms` }}>{text}</span>;
}
