import { createContext, useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { IconMicrophone, IconX } from "@tabler/icons-react";

import type { SwedishEngine } from "@/contracts/SwedishEngine";
import type { DictationLanguage } from "@/contracts/DictationLanguage";
import { LanguagePicker, ProjectWords } from "@/dictation/Options";
import { chatSpeech } from "@/dictation/engines";
import { vocabulary, type WordScope } from "@/dictation/words";
import type { Api } from "@/api";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DictatedText, type Spoken } from "./dictatedText";
import { Listening, type SpeechApi } from "./listening";
import { openMicrophone } from "./microphone";

interface Source {
  speech: SpeechApi;
  language: DictationLanguage | "ask";
  choose(language: DictationLanguage): Promise<void>;
}

/** The speech engine for the message fields, or null while dictation is off in Settings. */
export const DictationSource = createContext<Source | null>(null);

/** Names the engine should spell right. */
export const namesToSpell = (folders: string[], skills: { name: string }[], threads: { meta: { title: string } }[]) => [
  "Squad", ...folders.map(folder => folder.split(/[\\/]/).pop() ?? ""), ...skills.map(skill => skill.name),
  ...threads.slice(0, 10).map(row => row.meta.title),
];

/** Reads the setting at the start, and again when `settled` says that the settings dialog has closed. */
export function useDictationSource(api: Api, names: string[], settled: boolean): Source | null {
  const [language, setLanguage] = useState<Source["language"] | null>(null);
  const latest = useRef(names);
  useLayoutEffect(() => { latest.current = names; });
  const swedish = useRef<SwedishEngine>("tinyAsr");
  const { dictation: tiny, speech: whisper, largeSpeech: large } = api;
  const speech = useMemo(() => tiny && chatSpeech(tiny, whisper, large, () => swedish.current, () => latest.current), [tiny, whisper, large]);
  useEffect(() => {
    if (!speech || !settled) return;
    let current = true;
    api.settingsPage().then(({ values }) => {
      if (!current) return;
      swedish.current = SWEDISH[values.find(setting => setting.key === "dictation.swedish")?.value ?? ""] ?? "tinyAsr";
      const enabled = values.find(setting => setting.key === "dictation.enabled");
      const choice = values.find(setting => setting.key === "dictation.language");
      if (enabled?.value !== "true") setLanguage(null);
      else if (!choice?.inFile && !choice?.locked) setLanguage("ask");
      else setLanguage(choice.value === '"en"' ? "en" : "sv");
    }, () => undefined);
    return () => { current = false; };
  }, [api, speech, settled]);
  return useMemo(() => speech && language ? {
    speech, language,
    async choose(next: DictationLanguage) {
      await api.changeSetting("dictation.language", JSON.stringify(next), "Chose a language for chat dictation.");
      setLanguage(next);
    },
  } : null, [api, speech, language]);
}

/** The setting comes as JSON. */
const SWEDISH: Record<string, SwedishEngine> = { '"kbWhisperSmall"': "kbWhisperSmall", '"kbWhisperLarge"': "kbWhisperLarge" };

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
export function useDictation<Args extends unknown[]>(value: string, setValue: (text: string) => void, field: RefObject<HTMLTextAreaElement | null>, send: (...args: Args) => void, scope: WordScope | null) {
  const source = useContext(DictationSource);
  const [asking, ask] = useState(false);
  const active = useRef<Listening<number> | null>(null);
  const spell = useRef((text: string) => text);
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
    let current = true;
    const made = new Listening<number>({
      keepsUnfinished: true, begin: text.begin, isCurrent: text.isCurrent, isCommand: text.isCommand,
      hearing: words => { if (current) text.hearing(spell.current(words)); },
      hear: (words, round) => { if (current) text.hear(spell.current(words), round); },
    }, speech, (onSound, onLost) => openMicrophone(pcm => {
      button.current?.style.setProperty("--level", loudness(pcm).toFixed(2));
      onSound(pcm);
    }, onLost, speech.streaming ? 640 : 1600));
    setMic(made);
    const unhide = speech.onHidden(() => {
      active.current = null;
      ask(false);
      made.stop();
    });
    return () => {
      current = false;
      active.current = null;
      waiting.current = null;
      unhide();
      text.drop();
      made.stop();
      setSpoken(null);
      ask(false);
      setMic(null);
    };
  }, [speech, text, scope?.key]);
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

  const start = (language: DictationLanguage) => {
    const words = vocabulary(scope);
    spell.current = words.spell;
    field.current?.focus();
    void mic?.start(language, words.terms);
  };
  const toggle = () => {
    if (!mic || !source) return;
    waiting.current = null;
    if (mic.snapshot().on || mic.snapshot().phase === "restarting") return mic.stop();
    const input = field.current;
    if (input && document.activeElement !== input) {
      input.focus();
      input.setSelectionRange(value.length, value.length);
    }
    if (source.language === "ask") {
      active.current = mic;
      ask(true);
    } else start(source.language);
  };
  const choose = async (language: DictationLanguage) => {
    if (!source || !mic) return;
    await source.choose(language);
    if (active.current !== mic) return;
    ask(false);
    start(language);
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
    usable, button, toggle, ...state, scope, early: !speech?.streaming,
    picker: asking ? <LanguagePicker choose={choose} cancel={() => { ask(false); field.current?.focus(); }} /> : null,
    dismiss: () => mic?.dismiss(),
    spoken: spoken?.value === value ? spoken : null,
    hint: state.phase === "loading" ? speech?.streaming ? "Preparing dictation…" : "Loading the speech model. You can start talking." : state.phase === "listening" ? "Listening…" : undefined,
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
      if (waiting.current) {
        // Leave the worker to finish, but never put late words in the next draft.
        mic?.discard();
        text.drop();
        setSpoken(null);
      }
      waiting.current = null;
      send(...args);
    },
  };
}
export type Dictation = Pick<ReturnType<typeof useDictation>, "usable" | "button" | "toggle" | "on" | "phase" | "error" | "dismiss" | "spoken" | "hint" | "edited" | "early" | "scope" | "picker">;

export function DictateButton({ dictation }: { dictation: Dictation }) {
  const { usable, button, toggle, on, phase, error, dismiss } = dictation;
  if (!usable) return null;
  const busy = phase === "loading" || phase === "finishing" || phase === "restarting";
  const { scope, picker, early } = dictation;
  return <>
    {picker}
    {phase === "listening" && <span role="status" className="text-xs text-primary @max-[36rem]/composer:sr-only">Listening</span>}
    {scope && <ProjectWords key={scope.key} scope={scope} busy={phase !== "off"} />}
    <Button ref={button} type="button" size="icon-sm" variant="ghost" aria-label="Dictate" aria-pressed={on} title={(on ? "Stop dictating" : "Dictate") + " (Ctrl+D)"}
      // The caret stays where the words should go.
      onMouseDown={event => event.preventDefault()} onClick={toggle}
      className={cn("relative rounded-full pointer-coarse:size-10", on ? "text-primary before:absolute before:inset-0 before:scale-[calc(0.8+var(--level,0)*0.55)] before:rounded-full before:bg-primary/20 before:transition-transform before:duration-150" : "text-muted-foreground")}>
      <IconMicrophone className={cn("relative", busy && "motion-safe:animate-pulse")} />
    </Button>
    {busy && <span role="status" className="pointer-events-none absolute right-0 bottom-full z-20 mb-2 rounded-xl bg-popover px-3 py-2 text-xs text-popover-foreground shadow-sm ring-1 ring-foreground/10">
      {phase === "loading" ? early ? "Loading KB-Whisper… You can start talking." : "Preparing dictation… The first time it downloads a speech model." : "Writing the last words…"}
    </span>}
    {error && (
      <div role="alert" className="absolute right-0 bottom-full z-20 mb-2 flex max-w-full items-start gap-2 rounded-xl bg-popover py-2 pr-2 pl-3 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10">
        <span className="min-w-0 wrap-anywhere">{error}</span>
        <button type="button" aria-label="Close" className="rounded p-0.5 text-muted-foreground hover:text-foreground" onClick={dismiss}><IconX className="size-4" /></button>
      </div>
    )}
  </>;
}

/** Paint only the provisional portion in italics. */
export function SpokenWords({ text, heard }: { text: string; heard: number }) {
  return [...text.matchAll(/\S+\s*/g)].map((word, index) => (
    <span key={index} className={cn("spoken-word", word.index >= heard && "text-muted-foreground italic")}>{word[0]}</span>
  ));
}
