import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { IconArrowUp, IconEraser, IconMicrophone, IconMicrophoneOff, IconX } from "@tabler/icons-react";

import type { ThreadRow } from "@/contracts/ThreadRow";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { baseName, cn } from "@/lib/utils";
import { Decision } from "@/components/decision-inbox";
import { read, write } from "@/pages/localDraft";
import { Listening, type OpenMicrophone, type SpeechApi } from "@/pages/listening";
import { openMicrophone } from "@/pages/microphone";
import { cardKey, GRACE, questions, type Began, type Draft, type Question, type ThinkStore } from "./store";
import { answerCommand, byVoice } from "./voiceCommands";

/** Dictation pastes phrase by phrase, so a pause ends the thought. Typing waits for Enter. */
const PAUSE = 1200;

const LANGUAGE = "harness.think.language";

/** The microphone, or null where no speech engine is installed. `words` are names to spell right. */
export function useListening(store: ThinkStore, speech: SpeechApi | null, words: string[], open: OpenMicrophone = openMicrophone) {
  const [listening, setListening] = useState<Listening<Began> | null>(null);
  const [language, setLanguage] = useState(() => read(LANGUAGE) === "en" ? "en" : "sv");
  const latest = useRef(words);
  useLayoutEffect(() => { latest.current = words; });
  useEffect(() => {
    let made: Listening<Began> | null = null;
    let gone = false;
    const unhide = speech?.onHidden(() => made?.stop());
    void speech?.available().then(available => {
      if (gone || !available) return;
      made = new Listening(store, speech, open);
      setListening(made);
    }, () => undefined);
    return () => { gone = true; unhide?.(); made?.stop(); setListening(null); };
  }, [store, speech, open]);
  return listening && {
    listening, language,
    toggle: () => void listening.toggle(language, latest.current),
    setLanguage: (next: string) => { write(LANGUAGE, next === "en" ? "en" : ""); setLanguage(next); },
  };
}
export type Microphone = ReturnType<typeof useListening>;

const OFF = { on: false, phase: "off", error: "" } as const;
const none = () => () => undefined;

export function Panel({ store, microphone = null, rows, compact, inset, onClose }: {
  store: ThinkStore; microphone?: Microphone; rows: ThreadRow[]; compact: boolean; inset: boolean; onClose(): void;
}) {
  const state = useSyncExternalStore(store.subscribe, store.snapshot);
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const pasted = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mic = useSyncExternalStore(microphone?.listening.subscribe ?? none, microphone?.listening.snapshot ?? (() => OFF));
  // With the microphone on the hands may be busy elsewhere, so the focus stays where it is.
  const handsFree = useRef(false);
  useEffect(() => { handsFree.current = mic.on; }, [mic.on]);
  useEffect(() => { if (!handsFree.current) field.current?.focus(); }, [state.opened]);
  const heard = microphone?.listening;
  useEffect(() => () => heard?.stop(), [heard]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const known = (id: string) => rows.find(row => row.meta.id === id)?.meta.title;
  const where = ({ thread, folder }: Draft) => thread !== null ? known(thread) ?? "A thread that is gone" : folder ? `New thread in ${baseName(folder)}` : "New thread";
  const asked = questions(rows, state);
  const question = asked[0];
  const shown = question ? cardKey(question.thread, question.card.id) : null;
  // What was on screen when the text in the field began.
  const began = useRef<Began | undefined>(undefined);

  const settle = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
  };
  const startOver = () => {
    // Dictation that waits for its pause goes too. Text the user is typing stays.
    if (timer.current !== undefined) setText("");
    settle();
    began.current = undefined;
    store.clear();
  };
  const hear = (value: string) => {
    settle();
    setText("");
    store.hear(value, began.current);
    began.current = undefined;
  };

  return (
    <aside aria-label="Hands-free" className={cn("flex min-h-0 w-80 shrink-0 flex-col border-l border-foreground/8 text-sm max-sm:w-full",
      compact && "absolute inset-y-0 right-0 z-30 bg-background shadow-xl", inset && "pt-9")}>
      <header className="flex h-12 shrink-0 items-center gap-1 pr-2 pl-4">
        <h2 className="mr-auto font-heading font-semibold">Hands-free</h2>
        {microphone && <>
          <Button size="xs" variant="ghost" disabled={mic.phase !== "off"} aria-label={`Speech language: ${microphone.language === "en" ? "English" : "Swedish"}`} title="Speech language"
            onClick={() => microphone.setLanguage(microphone.language === "en" ? "sv" : "en")}>{microphone.language.toUpperCase()}</Button>
          <Button size="icon-sm" variant={mic.on ? "default" : "ghost"} aria-pressed={mic.on} aria-label="Microphone" aria-describedby="think-microphone" title={(mic.on ? "Stop listening" : "Listen") + " (Ctrl+Shift+J)"} onClick={microphone.toggle}>
            {mic.on ? <IconMicrophone /> : <IconMicrophoneOff />}
          </Button>
        </>}
        <Button size="icon-sm" variant="ghost" aria-label="Start over" title="Start over. Clears the notes, keeps the drafts." onClick={startOver}><IconEraser /></Button>
        <Button size="icon-sm" variant="ghost" aria-label="Close Hands-free" title="Close (Ctrl+J)" onClick={onClose}><IconX /></Button>
      </header>
      {microphone && (
        <p id="think-microphone" className="px-4 pb-3 text-xs leading-relaxed text-muted-foreground">
          <Badge variant="outline" className="mr-1.5 text-muted-foreground">Experimental</Badge>
          The microphone needs Referat’s dictation component.
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {question && !byVoice(question.card) && (
          <section aria-label="Question" className="mb-4 rounded-xl border border-amber-600/80 p-3 pb-2 dark:border-amber-400/65 [&_fieldset]:border-t-0 [&_fieldset]:py-0">
            <h3 className="mb-2 text-xs text-muted-foreground">{question.title}</h3>
            <Decision key={shown} meta={question.meta} card={question.card} onOpen={id => store.deps.open(id)} onAnswer={(_thread, _card, answer) => store.answer(question, answer)} onLater={() => store.skip(question)} />
          </section>
        )}
        {question && byVoice(question.card) && <Ask store={store} question={question} voice={mic.on} more={asked.length - 1} picked={state.picked?.card === shown ? state.picked?.answer ?? null : null} leaving={shown !== null && state.leaving.includes(shown)}
          unsent={shown ? state.unsent[shown] : undefined} hearing={state.hearing} />}
        {state.said.length > 0 && (
          <div aria-label="What you said" role="log" className="space-y-1 text-muted-foreground">
            {state.said.map((said, index) => (
              <p key={said.id} className={cn("wrap-anywhere", index === state.said.length - 1 && "text-foreground")}>
                {said.text}
                {said.failed && <span role="alert" className="block text-xs text-destructive">{said.failed}{" "}
                  <button type="button" className="underline" onClick={() => store.retry(said)}>Try again</button></span>}
              </p>
            ))}
          </div>
        )}
        {(mic.phase !== "off" || state.hearing) && (
          <p aria-label="Heard so far" className="pt-1 text-muted-foreground italic wrap-anywhere">
            {state.hearing || (mic.phase === "loading" ? "Loading the speech model. You can start talking." : mic.phase === "restarting" ? "Starts listening in a moment. Wait before you talk." : mic.phase === "finishing" ? "Writing the last words…" : "Listening…")}
          </p>
        )}
        {mic.error && <p role="alert" className="pt-1 text-destructive wrap-anywhere">{mic.error}</p>}
        {!question && !state.hearing && !state.said.length && !state.notes.length && !state.drafts.length && (
          <p className="text-muted-foreground">Think out loud. Ideas become notes here. Say what you want done, and the right agent gets it. In threads set to Ask me, you say yes first.</p>
        )}
        <div role="status" className="min-h-5 pt-2">
          {state.waiting > 0 ? <span className="meter" data-active aria-label="Thinking"><i /><i /><i /></span> : state.reply}
        </div>
        {state.error && <p role="alert" className="wrap-anywhere text-destructive">{state.error}</p>}
        {state.found && (
          <Block label={state.found.label}>
            {state.found.ids.filter(id => known(id) !== undefined).map(id => (
              <button key={id} type="button" className="block w-full truncate rounded-lg px-2 py-1.5 text-left hover:bg-foreground/5" onClick={() => store.deps.open(id)}>{known(id)}</button>
            ))}
          </Block>
        )}
        {state.drafts.map(draft => <DraftCard key={draft.id} store={store} draft={draft} where={where(draft)} numbered={state.drafts.length > 1 || draft.number > 1} leaving={state.leaving.includes(draft.id)} />)}
        {state.notes.length > 0 && (
          <Block label="Notes">
            <ul>
              {state.notes.map(note => (
                <li key={note.id} className="group flex items-start gap-2 py-1">
                  <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full ring-1 ring-primary" />
                  <span className="min-w-0 flex-1 wrap-anywhere">{note.text}</span>
                  <button type="button" aria-label={`Remove note: ${note.text}`} className="rounded p-0.5 text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => store.removeNote(note.id)}><IconX className="size-3.5" /></button>
                </li>
              ))}
            </ul>
          </Block>
        )}
      </div>
      <form className="flex items-end gap-2 p-3 pt-0" onSubmit={event => { event.preventDefault(); hear(text); }}>
        <Textarea id="think-field" ref={field} aria-label="Think, ask or say what to do" placeholder="Think, ask or say what to do…" className="max-h-40 min-h-10"
          value={text}
          onPaste={() => { pasted.current = true; }}
          onChange={event => {
            const value = event.target.value;
            if (!text) began.current = store.begin();
            setText(value);
            settle();
            if (pasted.current) timer.current = setTimeout(() => hear(value), PAUSE);
            pasted.current = false;
          }}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            hear(text);
          }} />
        <Button type="submit" size="icon-sm" aria-label="Say it" disabled={!text.trim()}><IconArrowUp /></Button>
      </form>
    </aside>
  );
}

function Block({ label, children }: { label: string; children: ReactNode }) {
  return <section aria-label={label} className="mt-4"><h3 className="mb-1 text-xs font-medium text-muted-foreground">{label}</h3>{children}</section>;
}

/** What goes by itself shows that it does, and for how long it can be stopped. */
function Leaving() {
  return <span aria-hidden className="mt-2 block h-0.5 origin-left animate-[leave_linear_forwards] rounded-full bg-primary motion-reduce:hidden" style={{ animationDuration: `${GRACE}ms` }} />;
}

function DraftCard({ store, draft, where, numbered, leaving }: { store: ThinkStore; draft: Draft; where: string; numbered: boolean; leaving: boolean }) {
  const card = useRef<HTMLElement>(null);
  // It must be seen to be stopped.
  useEffect(() => { if (leaving) card.current?.scrollIntoView?.({ block: "nearest" }); }, [leaving]);
  return (
    <section ref={card} aria-label={`Draft ${draft.number}`} className="mt-4 scroll-mb-4 rounded-xl bg-primary/10 p-3">
      <h3 className="mb-1.5 text-xs text-muted-foreground" role={leaving ? "status" : undefined}>{numbered && `${draft.number} · `}{leaving ? "Sending" : "Draft"} · {where}</h3>
      <Textarea aria-label={`Draft text ${draft.number}`} className="min-h-16 bg-background/60" value={draft.text} onChange={event => store.edit(draft.id, event.target.value)} />
      {leaving && <Leaving />}
      <div className="mt-2 flex gap-2">
        <Button size="sm" disabled={!draft.text.trim()} onClick={() => void store.send(draft)}>{draft.thread ? leaving ? "Send now" : "Send" : draft.folder ? leaving ? "Start now" : "Start" : "Choose folder"}</Button>
        {leaving && <Button size="sm" variant="ghost" onClick={() => store.hold(draft.id)}>Wait</Button>}
        <Button size="sm" variant="ghost" onClick={() => store.discard(draft.id)}>Discard</Button>
      </div>
    </section>
  );
}

/** Say the number, hear it back on screen, say yes where the thread asks for it. A click is an answer. */
function Ask({ store, question, voice, more, picked, leaving, unsent, hearing }: { store: ThinkStore; question: Question; /** The microphone listens. */ voice: boolean; more: number; picked: string | null; leaving: boolean; unsent?: string; hearing: string }) {
  const { card, title } = question;
  useEffect(() => store.show(question), [store, question]);
  // Lights up while the words are still on their way.
  const likely = answerCommand(hearing, card, null);
  return (
    <section aria-label="Question" className="mb-4 rounded-xl border border-amber-600/80 p-3 dark:border-amber-400/65">
      <h3 className="mb-1 text-xs text-muted-foreground">{title}</h3>
      <p className="mb-2 font-medium whitespace-pre-wrap wrap-anywhere">{card.question}</p>
      <ol className="space-y-1">
        {card.options.map((option, index) => (
          <li key={option}>
            <button type="button" aria-pressed={picked === option} data-likely={likely?.kind === "pick" && likely.answer === option || undefined} onClick={() => void store.answer(question, option)}
              className="flex w-full items-baseline gap-2 rounded-xl border px-2.5 py-1.5 pointer-coarse:py-2.5 text-left hover:bg-foreground/5 data-likely:bg-primary/8 aria-pressed:bg-primary/15">
              <span className="text-xs text-muted-foreground tabular-nums">{index + 1}</span>
              <span className="min-w-0 wrap-anywhere">{option}{option === card.recommended && <span className="ml-3 text-xs font-medium text-teal-700 dark:text-teal-300">Recommended</span>}</span>
            </button>
          </li>
        ))}
      </ol>
      {picked === null && unsent !== undefined && (
        <p className="mt-2 text-xs wrap-anywhere">Not sent: “{unsent}” <button type="button" className="underline" onClick={() => void store.answer(question, unsent)}>Try again</button></p>
      )}
      {picked === null ? (
        <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          <span className="mr-auto">{voice && (card.options.length ? "Say a number, or “answer” and your words. " : "Say “answer” and your words. ")}</span>
          {more > 0 && <Button size="sm" variant="ghost" onClick={() => store.skip(question)}>Next question</Button>}
        </div>
      ) : (
        <div className="mt-2">
          <p role="status" className="wrap-anywhere">{leaving ? `Answering “${picked}”` : `Answer “${picked}”?`}</p>
          {leaving && <Leaving />}
          <div className="mt-2 flex items-center gap-2">
            <Button size="sm" onClick={() => void store.answer(question, picked)}>Yes</Button>
            <Button size="sm" variant="ghost" onClick={store.undo}>Undo</Button>
            <span className="text-xs text-muted-foreground">or say “yes” or “undo”</span>
          </div>
        </div>
      )}
    </section>
  );
}
