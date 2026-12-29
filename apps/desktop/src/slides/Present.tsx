import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { IconChevronLeft, IconChevronRight, IconDeviceDesktopOff, IconLayoutGrid, IconNotes, IconPresentation, IconScreenShare, IconSwitchHorizontal, IconX, type Icon } from "@tabler/icons-react";

import { inTauri } from "@/host";
import { cn, message } from "@/lib/utils";
import { read, write } from "@/pages/localDraft";
import { WIDTH, HEIGHT, type Deck } from "./deck";
import { useAwake, useMoves } from "./gestures";
import { canOpen } from "./line";
import { back, follow, forward, goTo, shownAt, startAt, stepsOn } from "./place";
import { SIZES, Speaker } from "./Speaker";
import { Stage, type StageHandle } from "./Stage";
import { useAudience } from "./useAudience";

const SIZE = "harness.slides.notesSize";
/** A number that is not followed by Enter is forgotten. */
const TYPED_FOR = 4000;

async function fill(full: boolean) {
  if (inTauri()) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().setFullscreen(full);
  }
  if (full) await document.documentElement.requestFullscreen?.();
  else if (document.fullscreenElement) await document.exitFullscreen();
}

interface Props {
  deck: Deck;
  start: number;
  picture(path: string): Promise<string>;
  media(path: string): Promise<string>;
  close(at: number): void;
  /** All slides, over the presentation. */
  overview(at: number, go: (to: number) => void, close: () => void): ReactNode;
}

/** The slides over the whole screen, and what the speaker needs beside them. */
export function Present({ deck, start, picture, media, close, overview }: Props) {
  const [place, setPlace] = useState(() => startAt(start));
  const [seen, setSeen] = useState(deck);
  if (seen !== deck) {
    setSeen(deck);
    setPlace(follow(seen, deck, place));
  }
  const [notes, setNotes] = useState(false);
  const [all, setAll] = useState(false);
  const [typed, setTyped] = useState("");
  const [since, setSince] = useState(() => Date.now());
  const [problem, setProblem] = useState("");
  const [size, setSize] = useState(() => { const kept = Number(read(SIZE)); return SIZES.includes(kept) ? kept : 24; });
  const stage = useRef<HTMLDivElement>(null);
  const count = deck.slides.length;
  const shown = shownAt(deck, place);
  const leave = () => close(shown);
  const move = (on: boolean) => { setTyped(""); setPlace((on ? forward : back)(deck, place)); };
  const go = (to: number) => { setTyped(""); setPlace(goTo(deck, place, to)); };
  const resize = (step: 1 | -1) => {
    const next = SIZES[SIZES.indexOf(size) + step];
    if (!next) return;
    setSize(next);
    write(SIZE, String(next));
  };

  const audience = useAudience({
    deck, place, picture, media, closed: leave,
    // The next key can already be on its way, and it builds on this one.
    hear: (says) => flushSync(() => { if (says.type === "move") move(says.forward); else press(says.key, says.shift); }),
  });
  const apart = audience.line !== null;
  const speaking = apart || notes;
  const canPart = !apart && !inTauri() && canOpen();

  /** Says whether the key meant something. */
  const press = (key: string, shift: boolean): boolean => {
    if (/^\d$/.test(key)) setTyped((typed + key).slice(-4));
    else if (key === "Escape") { if (typed) setTyped(""); else if (all) setAll(false); else leave(); }
    else if (key === "Enter" && typed) go(Number(typed) - 1);
    else if (key === "Backspace" && typed) setTyped(typed.slice(0, -1));
    else if (["ArrowRight", "ArrowDown", "PageDown", "Enter"].includes(key) || (key === " " && !shift)) move(true);
    else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace", " "].includes(key)) move(false);
    else if (key === "Home") go(0);
    else if (key === "End") go(count - 1);
    else if (/^[b.]$/i.test(key)) setPlace({ ...place, black: !place.black });
    else if (/^[og]$/i.test(key)) setAll(!all);
    else if (/^s$/i.test(key)) { if (!apart) setNotes(!notes); }
    else if (speaking && (key === "+" || key === "=")) resize(1);
    else if (speaking && key === "-") resize(-1);
    else return false;
    return true;
  };

  const report = useEffectEvent((reason: unknown) => {
    setProblem(`Could not use the other screen. ${message(reason)}`);
  });
  const opened = useRef(false);
  const begin = useEffectEvent(async () => {
    const two = await audience.open(false).catch((reason: unknown) => { report(reason); return false; });
    opened.current = two;
    // Where the screen cannot be filled, the slides fill the window.
    if (!two) await fill(true).catch(() => undefined);
  });
  const left = useEffectEvent(() => { if (!document.fullscreenElement && !opened.current) leave(); });
  useEffect(() => {
    const before = document.activeElement;
    stage.current?.focus();
    void begin();
    const change = () => left();
    document.addEventListener("fullscreenchange", change);
    return () => {
      document.removeEventListener("fullscreenchange", change);
      void fill(false).catch(() => undefined);
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  const part = async () => {
    // A new window ends full screen, which is no wish to stop.
    opened.current = true;
    try {
      const two = await audience.open(true);
      opened.current = two;
      setProblem(two ? "" : "The browser did not open a window for the slides.");
    } catch (reason) {
      opened.current = false;
      setProblem(message(reason));
    }
  };
  useAwake();

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    const target = event.target instanceof Element ? event.target : null;
    if (all) {
      // The grid has its own keys, and a menu that is open is closed first.
      if (!/^(?:escape|[og])$/i.test(event.key) || document.querySelector('[role="menu"]')) return;
    } else if ((event.key === "Enter" || event.key === " ") && !typed && target?.closest("button")) return;
    if (!press(event.key, event.shiftKey)) return;
    event.preventDefault();
    event.stopPropagation();
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listen, true);
    return () => window.removeEventListener("keydown", listen, true);
  }, []);
  useEffect(() => {
    if (!typed) return;
    const timer = setTimeout(() => setTyped(""), TYPED_FOR);
    return () => clearTimeout(timer);
  }, [typed]);
  useEffect(() => {
    if (!problem) return;
    const timer = setTimeout(() => setProblem(""), 3 * TYPED_FOR);
    return () => clearTimeout(timer);
  }, [problem]);
  useEffect(() => { if (!all) stage.current?.focus(); }, [all]);

  const film = useRef<StageHandle>(null);
  const { busy, on } = useMoves(move, (x, y) => film.current?.toggle(x, y) ?? false);
  const button = (label: string, key: string, Shape: Icon, press: () => void, more: { disabled?: boolean; pressed?: boolean } = {}) => (
    <button type="button" className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-white/15 disabled:opacity-30 aria-pressed:bg-white/20" aria-label={label} title={key ? `${label} (${key})` : label}
      aria-pressed={more.pressed} disabled={more.disabled} onClick={press}><Shape className="size-5" /></button>
  );
  const bar = <>
    {button("Previous slide", "←", IconChevronLeft, () => move(false), { disabled: shown === 0 && place.step === 0 })}
    <span role="status" className="min-w-16 text-center text-sm whitespace-nowrap tabular-nums">{typed ? `Go to ${typed}` : `${shown + 1} of ${count}`}</span>
    {button("Next slide", "→", IconChevronRight, () => move(true), { disabled: shown === count - 1 && place.step >= stepsOn(deck, shown) && !place.black })}
    {button("All slides", "O", IconLayoutGrid, () => setAll(true))}
    {button("Black screen", "B", IconDeviceDesktopOff, () => setPlace({ ...place, black: !place.black }), { pressed: place.black })}
    {!apart && button(notes ? "Show only the slide" : "Speaker view", "S", notes ? IconPresentation : IconNotes, () => setNotes(!notes))}
    {speaking && canPart && button("Show the slides in a window of their own", "", IconScreenShare, () => void part())}
    {audience.line?.turn && button("Swap screens", "", IconSwitchHorizontal, () => { audience.line?.turn?.().catch((reason: unknown) => setProblem(message(reason))); })}
    {button("Stop presenting", "Esc", IconX, leave)}
  </>;
  return createPortal(
    // As high as a menu, so that one that is opened later stands above it.
    <div ref={stage} role="dialog" aria-modal aria-label="Presentation" tabIndex={-1}
      className={cn("fixed inset-0 z-50 bg-black outline-none select-none", !speaking && "touch-none", !speaking && !busy && !all && "cursor-none")}
      onClickCapture={(event) => { if (event.detail > 0 && !all) stage.current?.focus({ preventScroll: true }); }}>
      {speaking ? (
        <Speaker deck={deck} place={place} picture={picture} media={media} playing={!apart} since={since} restart={() => setSince(Date.now())} size={size} resize={resize} move={move}>
          <div className="flex w-full max-w-xl items-center justify-between gap-0.5">{bar}</div>
        </Speaker>
      ) : (
        <div className="grid h-full w-full place-items-center" {...on}>
          <div style={{ width: `min(100vw, calc(100vh * ${WIDTH / HEIGHT}))` }}><Stage ref={film} deck={deck} place={place} picture={picture} media={media} playing={!all} /></div>
          <div data-controls onClick={(event) => event.stopPropagation()}
            className={cn("absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center rounded-full bg-black/75 px-1.5 py-1 text-white ring-1 ring-white/20", !busy && !typed && "pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:opacity-100")}>{bar}</div>
        </div>
      )}
      {all && <div className="dark absolute inset-0 z-10 flex flex-col bg-background pt-[env(safe-area-inset-top)] text-foreground">{overview(shown, (to) => { setAll(false); go(to); }, () => setAll(false))}</div>}
      {problem && <p role="alert" className="absolute top-5 left-1/2 z-20 w-max max-w-[90vw] -translate-x-1/2 rounded-xl bg-neutral-900 px-4 py-2 text-sm text-white ring-1 ring-white/20">{problem}</p>}
    </div>, document.body);
}
