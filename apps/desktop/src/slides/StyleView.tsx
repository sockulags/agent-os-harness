import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";

import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { SlideStyles } from "@/contracts/SlideStyles";
import { cn, message } from "@/lib/utils";
import { readDeck } from "./deck";
import { SlideFrame } from "./SlideFrame";
import { applied, logoAddress, logoChange, showsLogo, startingStyles, styleBlock, styleChange } from "./style";
import type { StylesProps } from "./useStyles";

type Change = NonNullable<ReturnType<typeof styleChange>>;
interface Choice {
  id: string;
  name: string;
  scope?: string;
  /** How the agent finds it. */
  place: string;
  /** Null when only the agent can move the slides to it. */
  change: Change | null;
  /** The deck as it would look, or the style's own slides. */
  shown: string;
  own?: { path: string; everywhere: boolean };
}
interface Props extends StylesProps {
  choose(change: Change, name: string): void;
  remove(everywhere: boolean): void;
  close(): void;
}

function choices(source: string, styles: SlideStyles | null, starting: { id: string; source: string }[]): Choice[] {
  const now = styleBlock(source);
  const choice = (id: string, style: string, place: string, more?: Pick<Choice, "scope" | "own">): Choice => {
    const change = styleChange(source, style);
    return { id, name: styleBlock(style)?.name || "My style", place, change, shown: change ? applied(source, change) : style, ...more };
  };
  const found = [
    ...styles?.project ? [choice("project", styles.project.text, `the file ${styles.project.path}`, { scope: "This project", own: { path: styles.project.path, everywhere: false } })] : [],
    ...styles?.everywhere ? [choice("everywhere", styles.everywhere.text, `the file ${styles.everywhere.path}`, { scope: "All projects", own: { path: styles.everywhere.path, everywhere: true } })] : [],
    ...starting.map(({ id, source }) => choice(id, source, `styles/${id}.html in the slides skill`)),
  ];
  if (now && found.some(({ change }) => change?.insert === now.text)) return found;
  return [{ id: "now", name: "As it is now", place: "", change: null, shown: source }, ...found];
}

/** The deck, seen in other styles before one is chosen. */
export function StyleView({ buffer, source, at, go, picture, api, thread, open, send, choose, remove, close, write }: Props) {
  const [styles, setStyles] = useState<SlideStyles | null>(null);
  const [starting, setStarting] = useState<{ id: string; source: string }[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [wanted, setWanted] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const logo = useRef<HTMLInputElement>(null);
  const dark = useRef(false);
  const askLogo = (forDark: boolean) => { dark.current = forDark; logo.current?.click(); };
  const text = useMemo(() => source.toString(), [source]);
  const list = useMemo(() => choices(text, styles, starting).map((choice) => ({ ...choice, deck: readDeck(choice.shown) })), [text, styles, starting]);
  const now = styleBlock(text);
  const current = list.find(({ id, change }) => id === "now" || (now && change?.insert === now.text))!;
  const picked = list.find(({ id }) => id === wanted) ?? current;
  const same = picked === current;
  // A style that the slides cannot take on by themselves shows its own slides.
  const foreign = !same && !picked.change;
  const count = picked.deck.slides.length;
  const shown = Math.min(foreign ? page : at, count - 1);
  const turn = (to: number) => { if (to >= 0 && to < count) (foreign ? setPage : go)(to); };

  useEffect(() => {
    let here = true;
    box.current?.focus({ preventScroll: true });
    Promise.all([api.styles(thread), startingStyles()]).then(([styles, starting]) => {
      if (here) { setStyles(styles); setStarting(starting); }
    }, (reason: unknown) => { if (here) setProblem(message(reason)); });
    return () => { here = false; };
  }, [api, thread]);

  const ask = async () => {
    setBusy(true);
    try {
      if (!await buffer.flush()) throw new Error("The file could not be saved, so nothing was sent.");
      if (!await send(`Give the slides in \`${buffer.path}\` the style ${picked.name} from ${picked.place}. Read the slides skill first. Take the style's \`<style data-style>\` block and its layouts as they are, and keep what the slides say.`)) throw new Error("The message was not sent.");
      close();
    } catch (reason) {
      setProblem(message(reason));
      setBusy(false);
    }
  };
  const addLogo = async (file: File) => {
    setProblem(null);
    try {
      const change = logoChange(buffer.state.doc.toString(), dark.current ? "--logo-dark" : "--logo", await logoAddress(file));
      if (change) write(change);
    } catch (reason) { setProblem(message(reason)); }
  };
  const onKey = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[event.key];
    if (event.key === "Escape") close();
    else if (step && !event.ctrlKey && !event.metaKey && !event.altKey) turn(shown + step);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const arrow = "size-8 p-0 pointer-coarse:size-10";
  return (
    <div ref={box} role="group" aria-label="Change style" tabIndex={-1} onKeyDown={onKey} className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-6 text-[13px] outline-none">
      {problem && <ErrorText className="mb-2">{problem}</ErrorText>}
      <div className="flex min-h-10 flex-wrap items-center gap-1">
        <div role="group" aria-label="Slides" className="-ml-1.5 flex items-center">
          <Button size="sm" variant="ghost" className={arrow} aria-label="Previous slide" disabled={shown === 0} onClick={() => turn(shown - 1)}><IconChevronLeft className="size-4.5" /></Button>
          <span className="min-w-12 text-center tabular-nums">{shown + 1} of {count}</span>
          <Button size="sm" variant="ghost" className={arrow} aria-label="Next slide" disabled={shown === count - 1} onClick={() => turn(shown + 1)}><IconChevronRight className="size-4.5" /></Button>
        </div>
        {over && !foreign && <span className="ml-1.5 text-muted-foreground">Does not fit on the slide</span>}
        <span className="ml-auto" />
        <Button size="sm" variant="ghost" className="pointer-coarse:h-10" onClick={close}>Cancel</Button>
        {foreign ? <Button size="sm" className="pointer-coarse:h-10" disabled={busy} onClick={() => void ask()}>Ask the agent</Button>
          : <Button size="sm" className="pointer-coarse:h-10" disabled={same || buffer.state.readOnly} onClick={() => { if (picked.change) choose(picked.change, picked.name); }}>Use this style</Button>}
      </div>
      <div className="aspect-video overflow-hidden rounded-lg bg-white shadow-sm ring-1 ring-foreground/12">
        <SlideFrame key={foreign ? picked.id : "deck"} deck={picked.deck} index={shown} picture={picture} onOverflow={setOver} />
      </div>
      {foreign && <p className="pt-2 text-muted-foreground">{now ? "This style keeps its look in a way of its own" : "These slides have a design of their own"}, so the agent has to move them over. Above are the style’s own slides.</p>}
      <div role="radiogroup" aria-label="Styles" className="mt-4 grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3">
        {list.map((choice) => (
          <div key={choice.id} className="min-w-0">
            <button type="button" role="radio" aria-checked={choice === picked} onClick={() => { setWanted(choice.id); setPage(0); }} className="block w-full rounded-md text-left outline-none">
              <span className={cn("block overflow-hidden rounded-md ring-1 ring-foreground/12", choice === picked && "ring-2 ring-teal-600")}>
                <SlideFrame deck={choice.deck} index={choice.change || choice.id === "now" ? Math.min(at, choice.deck.slides.length - 1) : 0} picture={picture} />
              </span>
              <span className="mt-1.5 flex gap-1.5"><span className={cn("truncate", choice === picked && "font-medium")}>{choice.name}</span>{choice.scope && <span className="shrink-0 text-muted-foreground">{choice.scope}</span>}</span>
            </button>
            {choice.own && <div className="-ml-2 flex">
              <Button size="xs" variant="ghost" className="text-muted-foreground pointer-coarse:h-10" onClick={() => open({ path: choice.own!.path })}>Open</Button>
              <Button size="xs" variant="ghost" className="text-muted-foreground pointer-coarse:h-10" onClick={() => remove(choice.own!.everywhere)}>Remove</Button>
            </div>}
          </div>
        ))}
      </div>
      {showsLogo(text) && !buffer.state.readOnly && <div className="mt-5">
        <input ref={logo} type="file" accept="image/svg+xml,image/png,image/jpeg,image/webp" hidden aria-label="Logo" onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void addLogo(file);
        }} />
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="secondary" className="pointer-coarse:h-10" onClick={() => askLogo(false)}>Choose logo</Button>
          <Button size="sm" variant="ghost" className="pointer-coarse:h-10" onClick={() => askLogo(true)}>Logo for dark slides</Button>
        </div>
      </div>}
    </div>
  );
}
