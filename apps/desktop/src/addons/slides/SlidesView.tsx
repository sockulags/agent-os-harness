import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode, type Ref, type RefObject } from "react";
import { isolateHistory, redo, undo } from "@codemirror/commands";
import { getOriginalDoc } from "@codemirror/merge";
import { Transaction, type ChangeSpec } from "@codemirror/state";
import { IconChevronLeft, IconChevronRight, IconDots, IconLayoutGrid, IconPhotoPlus } from "@tabler/icons-react";

import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { lineStart, type FileBuffer } from "@/files/buffer";
import { ChangeBar, SendComments } from "@/files/ChangeBar";
import type { FileComment } from "@/files/comments";
import type { FilePaneProps } from "@/files/FilePane";
import { reference, type About } from "@/files/message";
import { useSession } from "@/files/session";
import { staleCharts } from "./chart-source";
import { readDeck, slideBefore, touches, wholeLines, type Slide } from "./deck";
import { slideEdit, slideNow, wordsIn } from "./follow";
import { Marked, type Edit, type MarkedHandle } from "./Marked";
import { placeSigns } from "./media";
import { ACCEPTED } from "./pictures";
import { NotesField } from "./NotesField";
import { movedTo, moveSlide } from "./order";
import { Overview } from "./Overview";
import { Present } from "./Present";
import { SlideFrame, type FrameHandle } from "./SlideFrame";
import { shape } from "./source";
import { useChart } from "./useChart";
import { useMedia } from "./useMedia";
import { useStyles } from "./useStyles";

interface Props extends FilePaneProps {
  buffer: FileBuffer;
  line?: number;
  presenting: boolean;
  stop(): void;
}

const holds = (slide: Slide, { from }: { from: number }) => from >= slide.from && from < slide.to;

/** A deck from the thread's folder. It is the same file as in the editor, drawn as the slides it holds. */
export default function SlidesView(props: Props) {
  const { buffer, line, thread, api, attach, presenting, stop } = props;
  const { doc } = buffer.state;
  const original = getOriginalDoc(buffer.state);
  const deck = useMemo(() => readDeck(doc.toString()), [doc]);
  const blocks = buffer.changes;
  const changed = blocks.length > 0;
  const before = useMemo(() => changed ? readDeck(original.toString()) : null, [original, changed]);
  const { slides } = deck;

  const about: About = (comment) => {
    const at = slides.findIndex((slide) => holds(slide, comment));
    const slide = slides[at];
    if (!slide) return null;
    const words = slide.places.filter(({ from, to }) => slide.from + from >= comment.from && slide.from + to <= comment.to)[0]?.texts.map(({ value }) => value).join("");
    return { place: `slide ${at + 1}`, text: (words ?? "").replace(/\s+/g, " ").trim().slice(0, 300) };
  };
  const { problem, ready, box, begin, sendReady, ...session } = useSession(buffer, props, about);

  const [picked, setPicked] = useState<{ slide: number; place: number; shape: string } | null>(null);
  const [at, setAt] = useState(0);
  const [all, setAll] = useState(false);
  const shown = Math.max(0, Math.min(at, slides.length - 1));
  const scroller = useRef<HTMLDivElement>(null);
  // The button that was pressed goes away, and the keyboard must stay with the slides.
  const stay = () => scroller.current?.focus({ preventScroll: true });
  const settle = (keep: boolean, chunks: typeof blocks) => { session.settle(keep, chunks); stay(); };
  const frame = useRef<FrameHandle>(null);
  const media = useMedia({ api, thread, path: buffer.path, frame, onThreadChanged: props.onThreadChanged, change: (...late) => arrive(...late) });
  const { picture } = media;
  const go = (to: number) => {
    media.calm();
    setPicked(null);
    setAll(false);
    setAt(Math.max(0, Math.min(slides.length - 1, to)));
    stay();
  };
  /** Small steps in a row, as from the arrow keys, are taken back together. */
  const write = (changes: ChangeSpec, small = false) => {
    buffer.dispatch(small ? { changes, userEvent: "input.type" } : { changes, userEvent: "input", annotations: isolateHistory.of("full") });
    const stale = staleCharts(buffer.state.doc.toString());
    if (stale.length) buffer.dispatch({ changes: stale, userEvent: "input", annotations: Transaction.addToHistory.of(false) });
  };
  const marked = useRef<MarkedHandle>(null);
  // Two edits can come before the slides are drawn again, and each must build on the file as it is.
  const now = () => buffer.state.doc === doc ? slides : readDeck(buffer.state.doc.toString()).slides;
  const edit = (index: number, drawn: Slide, source: string, how: Parameters<Edit>[2] = {}) => {
    const changes = slideEdit(now(), drawn, source);
    media.calm();
    if (!changes) {
      const words = wordsIn(drawn, source);
      return media.tell(`This slide was removed or rewritten meanwhile, so your change was not saved.${words && ` You wrote: “${words}”`}`);
    }
    if (changes.length) write(changes, how.small);
    if (how.mark === undefined) return;
    const next = how.mark === null ? undefined : readDeck(source).slides[0];
    setPicked(next ? { slide: index, place: how.mark!, shape: shape(next) } : null);
  };
  /** A file takes a while to come, and goes on the slide as that is by then. */
  const arrive: Parameters<typeof useMedia>[0]["change"] = (seen, make) => {
    const slides = now();
    const at = slideNow(slides, seen);
    const slide = slides[at];
    if (!slide) throw new Error("The slide was removed meanwhile, so the file was not put on it.");
    const { source, mark } = make(slide);
    edit(at, slide, source, at === shown ? { mark } : {});
  };
  const style = useStyles({ ...props, source: doc, slides: slides.length, at: shown, go, picture, write });

  const goTo = useEffectEvent((line: number) => {
    const at = lineStart(buffer, line);
    const index = slides.findIndex(({ to }) => to > at);
    if (index >= 0) { setAt(index); setAll(false); }
  });
  useEffect(() => { if (line !== undefined) goTo(line); }, [line]);
  const touched = slides.flatMap((slide, index) => blocks.some((block) => touches(slide, block)) ? [index] : []);
  // Someone who is at work on a slide stays there. The bar above leads to the change.
  const showFirst = useEffectEvent(() => {
    if (touched[0] !== undefined && !touched.includes(shown) && !scroller.current?.contains(document.activeElement)) setAt(touched[0]);
  });
  useEffect(() => { if (changed) showFirst(); }, [changed]);
  useEffect(() => {
    // Slides can come up behind an open window, which keeps the keyboard.
    const window = document.activeElement?.closest("[role=dialog]");
    if (!all && (!window || window.contains(scroller.current))) stay();
  }, [all]);
  const jump = (step: 1 | -1) => {
    const next = step === 1 ? touched.find((index) => index > shown) ?? touched[0] : touched.filter((index) => index < shown).at(-1) ?? touched.at(-1);
    if (next !== undefined) go(next);
  };

  const onKey = (event: KeyboardEvent) => {
    if (marked.current?.key(event)) return;
    if (event.key === "Escape" && picked) return setPicked(null);
    const step = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[event.key];
    if (step && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      return go(shown + step);
    }
    const key = event.key.toLowerCase();
    if (key === "o" && !event.ctrlKey && !event.metaKey && !event.altKey && slides.length > 0) {
      event.preventDefault();
      return setAll(true);
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const target = { state: buffer.state, dispatch: buffer.apply };
    if (key === "s") void buffer.flush();
    else if (key === "z" && !event.shiftKey) undo(target);
    else if (key === "y" || key === "z") redo(target);
    else return void again(event);
    event.preventDefault();
  };
  const loose = blocks.filter((block) => !slides.some((slide) => touches(slide, block)));
  const canWrite = !buffer.state.readOnly;
  const order = (from: number, to: number) => {
    write(moveSlide(doc.toString(), slides, from, to));
    setAt(movedTo(shown, from, to));
    setPicked(null);
  };
  const menu = (index: number) => canWrite && <SlideMenu index={index} count={slides.length}
    move={(step) => order(index, index + step)}
    copy={() => {
      const { from, to, source } = slides[index]!;
      const start = doc.lineAt(from);
      write({ from: to, insert: `\n${/^\s*/.exec(doc.sliceString(start.from, from))![0]}${source}` });
      setAt(all || presenting ? movedTo(shown, slides.length, index + 1) : index + 1);
    }}
    remove={() => {
      write(wholeLines(doc.toString(), slides[index]!));
      if (index < shown) setAt(shown - 1);
      if (!all && !presenting) stay();
    }}>{index === shown && !all && !presenting && style.items}</SlideMenu>;
  const overview = (at: number, go: (to: number) => void, close: () => void, large = false) => (
    <Overview deck={deck} at={at} picture={picture} media={media.media} changed={touched} go={go} close={close} order={canWrite ? order : undefined} menu={menu} onKey={onKey} large={large} />
  );

  if (style.view) return style.view;
  return <>
    {(problem ?? media.trouble) && <ErrorText className="px-4 py-2">{problem ?? media.trouble}</ErrorText>}
    <ChangeBar count={blocks.length} jump={jump} settle={(keep) => { session.settleAll(keep); stay(); }} />
    {all && slides.length > 0 ? overview(shown, go, () => setAll(false)) : <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-6 outline-none" tabIndex={-1}
      // A menu is outside the slides, though its keys are heard here.
      onKeyDown={(event) => { if (event.currentTarget.contains(event.target as Node) && !(event.target instanceof HTMLTextAreaElement)) onKey(event.nativeEvent); }}
      onPaste={(event) => {
        const files = [...event.clipboardData.files];
        if (!canWrite || !files.length || event.target instanceof HTMLTextAreaElement) return;
        event.preventDefault();
        media.add(files);
      }}
      onDragOver={(event) => { if (canWrite && event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
      onDrop={(event) => {
        if (!canWrite || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        media.add([...event.dataTransfer.files]);
      }}
      onClick={(event) => { if (event.target === event.currentTarget) setPicked(null); }}>
      {style.notice}
      {loose.map((block) => {
        const gone = before?.slides.filter(({ from }) => from >= block.fromA && from < block.toA) ?? [];
        return (
          <Change key={`${block.fromA}-${block.fromB}`} keep={() => settle(true, [block])} undo={() => settle(false, [block])}>
            {gone.length ? `Removed: ${gone.map(({ title }) => title || "a slide without text").join(", ")}` : "The design of all slides changed"}
          </Change>
        );
      })}
      {slides.length === 0 && <p className="px-1 py-6 text-sm text-muted-foreground">There are no slides in this file yet.</p>}
      {slides.slice(shown, shown + 1).map((slide) => {
        const index = shown;
        const mine = blocks.filter((block) => touches(slide, block));
        const comments = buffer.comments.filter((comment) => holds(slide, comment));
        // An agent may write on the slide meanwhile. The mark stays as long as it means the same part.
        const here = picked?.slide === index && picked.shape === shape(slide) ? picked.place : null;
        const place = here === null ? null : slide.places[here];
        const at = place && { from: slide.from + place.from, to: slide.from + place.to };
        const old = mine.length && before ? slideBefore(slide, slides, before.slides, blocks) : null;
        return (
          <section key={index} aria-label={`Slide ${index + 1}`}>
            <SlideCard index={index} count={slides.length} go={go} picture={picture} media={media.media} deck={deck} before={old && before ? { deck: before, index: before.slides.indexOf(old) } : null}
              noted={comments.filter(({ state }) => state !== "sent").flatMap(({ from, to }) => {
                const at = slide.places.findIndex((place) => slide.from + place.from === from && slide.from + place.to === to);
                return at < 0 ? [] : [at];
              })}
              picked={here} pick={(next) => { setPicked(next === null ? null : { place: next, slide: index, shape: shape(slide) }); }}
              edit={canWrite ? (drawn, source, how) => edit(index, drawn, source, how) : undefined}
              frame={frame} marked={marked} stay={stay} adding={media.adding}
              add={canWrite ? (files, at) => media.add(files, at) : undefined}
              replace={(place, file) => media.replace(place, file)}
              onKey={onKey}
              comment={() => { if (at) begin(at.from, at.to); setPicked(null); }}
              attach={() => { if (at) attach(`${reference(buffer.path, doc, at)} (slide ${index + 1})`); setPicked(null); }}
              changes={mine.length ? { fresh: !old, keep: () => settle(true, mine), undo: () => settle(false, mine) } : null}
              menu={menu(index)} all={() => { setPicked(null); setAll(true); }} />
            {comments.map((comment) => <CommentRow key={comment.id} comment={comment}>{box(comment)}</CommentRow>)}
          </section>
        );
      })}
    </div>}
    <SendComments count={ready.length} send={sendReady} />
    {presenting && slides.length > 0 && <Present deck={deck} start={shown} picture={picture} media={media.media} close={(at) => { stop(); setAll(false); setAt(at); }}
      overview={(at, go, close) => overview(at, go, close, true)} />}
  </>;
}

/** The rest of the app does not hear keys that are pressed in a slide. */
function again(event: KeyboardEvent) {
  if (event.view === window) return;
  const copy = new KeyboardEvent("keydown", { key: event.key, code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey, bubbles: true, cancelable: true });
  if (!window.dispatchEvent(copy)) event.preventDefault();
}

function CommentRow({ comment, children }: { comment: FileComment; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const draft = comment.state === "draft";
  useEffect(() => {
    if (!draft || typeof ResizeObserver === "undefined") return;
    // The box grows with its text and with the list that @ opens.
    const watch = new ResizeObserver(() => { if (row.current?.contains(document.activeElement)) row.current.scrollIntoView({ block: "nearest" }); });
    watch.observe(row.current!);
    return () => watch.disconnect();
  }, [draft]);
  return <div ref={row} className="mt-2 max-w-[38rem] scroll-mb-4">{children}</div>;
}

function Change({ children, keep, undo }: { children: ReactNode; keep(): void; undo(): void }) {
  return (
    <div className="mb-2 flex items-center gap-1 text-[13px]">
      <span className="mr-auto min-w-0 py-1 wrap-anywhere">{children}</span>
      <Button size="xs" variant="ghost" className="pointer-coarse:h-10" onClick={undo}>Undo</Button>
      <Button size="xs" variant="secondary" className="pointer-coarse:h-10" onClick={keep}>Keep</Button>
    </div>
  );
}

function SlideMenu({ index, count, move, copy, remove, children }: { children: ReactNode; index: number; count: number; move(step: 1 | -1): void; copy(): void; remove(): void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="xs" variant="ghost" className="text-muted-foreground pointer-coarse:size-10" aria-label={`More for slide ${index + 1}`}><IconDots /></Button>} />
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuItem disabled={index === 0} onClick={() => move(-1)}>Move earlier</DropdownMenuItem>
        <DropdownMenuItem disabled={index === count - 1} onClick={() => move(1)}>Move later</DropdownMenuItem>
        <DropdownMenuItem onClick={copy}>Duplicate</DropdownMenuItem>
        <DropdownMenuItem onClick={remove}>Remove</DropdownMenuItem>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type FrameProps = Parameters<typeof SlideFrame>[0];
interface CardProps extends Pick<FrameProps, "deck" | "index" | "picture" | "media" | "noted" | "onKey"> {
  count: number;
  go(to: number): void;
  before: Pick<FrameProps, "deck" | "index"> | null;
  picked: number | null;
  pick(place: number | null): void;
  edit?: Edit;
  frame: RefObject<FrameHandle | null>;
  marked: Ref<MarkedHandle>;
  stay(): void;
  add?(files: File[], at?: { x: number; y: number }): void;
  replace(place: number, file: File): void;
  adding: boolean;
  comment(): void;
  attach(): void;
  changes: { fresh: boolean; keep(): void; undo(): void } | null;
  menu: ReactNode;
  all(): void;
}

function SlideCard({ deck, index, count, go, picture, media, before, noted, picked, pick, edit, frame, marked, stay, add, replace, adding, onKey, comment, attach, changes, menu, all }: CardProps) {
  const chart = useChart(frame, deck.slides[index]!, edit);
  const [drawing, setDrawing] = useState(0);
  const chooser = useRef<HTMLInputElement>(null);
  /** What the chosen file takes the place of, or null when it is new on the slide. */
  const instead = useRef<number | null>(null);
  const choose = (place: number | null) => {
    instead.current = place;
    chooser.current!.multiple = place === null;
    chooser.current!.click();
  };
  const [over, setOver] = useState(false);
  const [back, setBack] = useState(false);
  const old = back ? before : null;
  return <>
    <div className="flex min-h-10 flex-wrap items-center gap-1 text-[13px]">
      <div role="group" aria-label="Slides" className="-ml-1.5 flex items-center">
        <Button size="sm" variant="ghost" className="size-8 p-0 pointer-coarse:size-10" aria-label="Previous slide" title="Previous slide (←)" disabled={index === 0} onClick={() => go(index - 1)}><IconChevronLeft className="size-4.5" /></Button>
        <span className="min-w-12 text-center tabular-nums">{index + 1} of {count}</span>
        <Button size="sm" variant="ghost" className="size-8 p-0 pointer-coarse:size-10" aria-label="Next slide" title="Next slide (→)" disabled={index === count - 1} onClick={() => go(index + 1)}><IconChevronRight className="size-4.5" /></Button>
        <Button size="sm" variant="ghost" className="size-8 p-0 text-muted-foreground pointer-coarse:size-10" aria-label="All slides" title="All slides (O)" onClick={all}><IconLayoutGrid className="size-4" /></Button>
      </div>
      {changes && <span className="ml-1.5">{changes.fresh ? "New slide" : "Changed"}</span>}
      {over && <span className="ml-1.5 text-muted-foreground">Does not fit on the slide</span>}
      <span className="ml-auto" />
      {changes && before && <Button size="xs" variant="ghost" className="pointer-coarse:h-10" aria-pressed={back} onClick={() => { pick(null); setBack(!back); }}>{back ? "Show after" : "Show before"}</Button>}
      {changes && <>
        <Button size="xs" variant="ghost" className="pointer-coarse:h-10" onClick={changes.undo}>Undo</Button>
        <Button size="xs" variant="secondary" className="pointer-coarse:h-10" onClick={changes.keep}>Keep</Button>
      </>}
      {adding && <span role="status" className="mr-1 text-muted-foreground">Adding…</span>}
      {add && !old && <>
        <Button size="xs" variant="ghost" className="text-muted-foreground pointer-coarse:size-10" aria-label="Add picture, video or sound" title="Add picture, video or sound" onClick={() => choose(null)}><IconPhotoPlus className="size-4" /></Button>
        <input ref={chooser} type="file" multiple accept={ACCEPTED} hidden onChange={(event) => {
          const files = [...event.target.files ?? []];
          event.target.value = "";
          if (instead.current === null) add(files);
          else if (files[0]) replace(instead.current, files[0]);
        }} />
      </>}
      {menu}
    </div>
    <div className="relative">
      <div className="aspect-video overflow-hidden rounded-lg bg-white shadow-sm ring-1 ring-foreground/12">
        {old ? <SlideFrame key="before" deck={old.deck} index={old.index} picture={picture} media={media} />
          : <SlideFrame key="now" ref={frame} deck={deck} index={index} picture={picture} media={media} noted={noted} picked={picked}
            pick={pick} edit={edit} onChart={chart.open} onKey={onKey} onOverflow={setOver} onFiles={add} onDrawn={(slide) => { placeSigns(slide); setDrawing((count) => count + 1); }} />}
      </div>
      {picked !== null && !old && (
        <Marked key={picked} ref={marked} frame={frame} place={picked} drawing={drawing} pick={pick} edit={edit} replace={add && choose} numbers={chart.open} comment={comment} attach={attach} stay={stay} />
      )}
    </div>
    {!old && chart.editor}
    <NotesField key={old ? "before" : "now"} slide={old ? old.deck.slides[old.index]! : deck.slides[index]!} edit={old ? undefined : edit} />
  </>;
}
