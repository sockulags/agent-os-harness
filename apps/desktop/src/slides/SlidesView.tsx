import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { isolateHistory, redo, undo } from "@codemirror/commands";
import { getOriginalDoc } from "@codemirror/merge";
import type { ChangeSpec } from "@codemirror/state";
import { IconDots } from "@tabler/icons-react";

import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { lineStart, type FileBuffer } from "@/files/buffer";
import { ChangeBar, SendComments } from "@/files/ChangeBar";
import type { FileComment } from "@/files/comments";
import type { FilePaneProps } from "@/files/FilePane";
import { reference, type About } from "@/files/message";
import { slashes } from "@/files/paths";
import { useSession } from "@/files/session";
import { readDeck, slideBefore, slideEdit, touches, wholeLines, type Slide } from "./deck";
import { Present } from "./Present";
import { SlideFrame, type FrameHandle, type Picked } from "./SlideFrame";

interface Props extends FilePaneProps {
  buffer: FileBuffer;
  line?: number;
  presenting: boolean;
  stop(): void;
}

/** A path in the deck, from the thread's folder. */
function beside(deck: string, path: string) {
  const parts = slashes(deck).split("/").slice(0, -1);
  for (const part of decodeURI(path).replace(/[?#].*$/, "").split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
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

  const pictures = useRef(new Map<string, Promise<string>>());
  const picture = useMemo(() => (path: string) => {
    const inside = beside(buffer.path, path);
    const known = pictures.current.get(inside);
    if (known) return known;
    const loading = api.picture(thread, inside);
    pictures.current.set(inside, loading);
    // The agent may add the picture after the slide that shows it.
    loading.catch(() => pictures.current.delete(inside));
    return loading;
  }, [api, thread, buffer.path]);

  const [picked, setPicked] = useState<(Picked & { slide: number; source: string }) | null>(null);
  const rows = useRef<(HTMLElement | null)[]>([]);
  const current = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const reveal = (index: number) => {
    current.current = index;
    rows.current[index]?.scrollIntoView({ block: "nearest" });
  };
  // The button that was pressed goes away, and the keyboard must stay with the slides.
  const stay = () => scroller.current?.focus({ preventScroll: true });
  const settle = (keep: boolean, chunks: typeof blocks) => { session.settle(keep, chunks); stay(); };
  /** The slide the user last did something with, if it is still in view, or else the first that is. */
  const looking = () => {
    const view = scroller.current?.getBoundingClientRect();
    const seen = (row?: HTMLElement | null) => {
      if (!row || !view) return false;
      const { top, bottom } = row.getBoundingClientRect();
      return (top + bottom) / 2 >= view.top && (top + bottom) / 2 <= view.bottom;
    };
    return seen(rows.current[current.current]) ? current.current : Math.max(0, rows.current.findIndex(seen));
  };
  const write = (changes: ChangeSpec) => buffer.dispatch({ changes, userEvent: "input", annotations: isolateHistory.of("full") });

  const goTo = useEffectEvent((line: number) => {
    const at = lineStart(buffer, line);
    const index = slides.findIndex(({ to }) => to > at);
    if (index >= 0) reveal(index);
  });
  useEffect(() => { if (line !== undefined) goTo(line); }, [line]);
  const touched = slides.flatMap((slide, index) => blocks.some((block) => touches(slide, block)) ? [index] : []);
  const showFirst = useEffectEvent(() => { if (touched[0] !== undefined) reveal(touched[0]); });
  useEffect(() => { if (changed) showFirst(); }, [changed]);
  const jump = (step: 1 | -1) => {
    const at = current.current;
    const next = step === 1 ? touched.find((index) => index > at) ?? touched[0] : touched.filter((index) => index < at).at(-1) ?? touched.at(-1);
    if (next !== undefined) reveal(next);
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape" && picked) return setPicked(null);
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    const target = { state: buffer.state, dispatch: buffer.apply };
    if (key === "s") void buffer.flush();
    else if (key === "z" && !event.shiftKey) undo(target);
    else if (key === "y" || key === "z") redo(target);
    else return void again(event);
    event.preventDefault();
  };
  const loose = blocks.filter((block) => !slides.some((slide) => touches(slide, block)));
  const canWrite = !buffer.state.readOnly;

  return <>
    {problem && <ErrorText className="px-4 py-2">{problem}</ErrorText>}
    <ChangeBar count={blocks.length} jump={jump} settle={(keep) => { session.settleAll(keep); stay(); }} />
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-[30vh] outline-none" tabIndex={-1}
      onKeyDown={(event) => { if (!(event.target instanceof HTMLTextAreaElement)) onKey(event.nativeEvent); }}
      onClick={(event) => { if (event.target === event.currentTarget) setPicked(null); }}>
      {loose.map((block) => {
        const gone = before?.slides.filter(({ from }) => from >= block.fromA && from < block.toA) ?? [];
        return (
          <Change key={`${block.fromA}-${block.fromB}`} keep={() => settle(true, [block])} undo={() => settle(false, [block])}>
            {gone.length ? `Removed: ${gone.map(({ title }) => title || "a slide without text").join(", ")}` : "The design of all slides changed"}
          </Change>
        );
      })}
      {slides.length === 0 && <p className="px-1 py-6 text-sm text-muted-foreground">There are no slides in this file yet.</p>}
      {slides.map((slide, index) => {
        const mine = blocks.filter((block) => touches(slide, block));
        const comments = buffer.comments.filter((comment) => holds(slide, comment));
        const here = picked?.slide === index && picked.source === slide.source ? picked : null;
        const place = here && slide.places[here.place];
        const at = place && { from: slide.from + place.from, to: slide.from + place.to };
        const old = mine.length && before ? slideBefore(slide, slides, before.slides, blocks) : null;
        return (
          <section key={index} ref={(node) => { rows.current[index] = node; }} aria-label={`Slide ${index + 1}`} className="scroll-my-3 pb-5">
            <SlideCard index={index} picture={picture} deck={deck} before={old && before ? { deck: before, index: before.slides.indexOf(old) } : null}
              noted={comments.filter(({ state }) => state !== "sent").flatMap(({ from, to }) => {
                const at = slide.places.findIndex((place) => slide.from + place.from === from && slide.from + place.to === to);
                return at < 0 ? [] : [at];
              })}
              picked={here} pick={(next) => { current.current = index; setPicked(next && { ...next, slide: index, source: slide.source }); }}
              edit={canWrite ? (drawn, source) => {
                const changes = slideEdit(slides, index, drawn, source);
                if (changes?.length) write(changes);
              } : undefined}
              onKey={onKey}
              comment={() => { if (at) begin(at.from, at.to); setPicked(null); }}
              attach={() => { if (at) attach(`${reference(buffer.path, doc, at)} (slide ${index + 1})`); setPicked(null); }}
              changes={mine.length ? { fresh: !old, keep: () => settle(true, mine), undo: () => settle(false, mine) } : null}
              menu={canWrite && <SlideMenu index={index} count={slides.length}
                move={(step) => {
                  const other = slides[index + step]!;
                  write([{ from: slide.from, to: slide.to, insert: other.source }, { from: other.from, to: other.to, insert: slide.source }]);
                  reveal(index + step);
                }}
                copy={() => {
                  const start = doc.lineAt(slide.from);
                  write({ from: slide.to, insert: `\n${/^\s*/.exec(doc.sliceString(start.from, slide.from))![0]}${slide.source}` });
                }}
                remove={() => { write(wholeLines(doc.toString(), slide)); stay(); }} />} />
            {comments.map((comment) => <CommentRow key={comment.id} comment={comment}>{box(comment)}</CommentRow>)}
          </section>
        );
      })}
    </div>
    <SendComments count={ready.length} send={sendReady} />
    {presenting && slides.length > 0 && <Present deck={deck} start={looking} picture={picture} close={(at) => { stop(); reveal(at); }} />}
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

function SlideMenu({ index, count, move, copy, remove }: { index: number; count: number; move(step: 1 | -1): void; copy(): void; remove(): void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="xs" variant="ghost" className="text-muted-foreground pointer-coarse:size-10" aria-label={`More for slide ${index + 1}`}><IconDots /></Button>} />
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={index === 0} onClick={() => move(-1)}>Move up</DropdownMenuItem>
        <DropdownMenuItem disabled={index === count - 1} onClick={() => move(1)}>Move down</DropdownMenuItem>
        <DropdownMenuItem onClick={copy}>Duplicate</DropdownMenuItem>
        <DropdownMenuItem onClick={remove}>Remove</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type FrameProps = Parameters<typeof SlideFrame>[0];
interface CardProps extends Pick<FrameProps, "deck" | "index" | "picture" | "noted" | "edit" | "onKey"> {
  before: Pick<FrameProps, "deck" | "index"> | null;
  picked: Picked | null;
  pick(picked: Picked | null): void;
  comment(): void;
  attach(): void;
  changes: { fresh: boolean; keep(): void; undo(): void } | null;
  menu: ReactNode;
}

function SlideCard({ deck, index, picture, before, noted, picked, pick, edit, onKey, comment, attach, changes, menu }: CardProps) {
  const frame = useRef<FrameHandle>(null);
  const [near, watch] = useNear();
  const [over, setOver] = useState(false);
  const [back, setBack] = useState(false);
  const old = back ? before : null;
  const action = "rounded-md px-2.5 py-1 hover:bg-foreground/8 pointer-coarse:min-h-10 pointer-coarse:px-3.5";
  return <>
    <div className="flex min-h-8 items-center gap-1 text-[13px] pointer-coarse:min-h-11">
      <span className="text-muted-foreground tabular-nums">{index + 1}</span>
      {changes && <span className="ml-1.5">{changes.fresh ? "New slide" : "Changed"}</span>}
      {over && <span className="ml-1.5 text-muted-foreground">Does not fit on the slide</span>}
      <span className="ml-auto" />
      {changes && before && <Button size="xs" variant="ghost" className="pointer-coarse:h-10" aria-pressed={back} onClick={() => { pick(null); setBack(!back); }}>{back ? "Show after" : "Show before"}</Button>}
      {changes && <>
        <Button size="xs" variant="ghost" className="pointer-coarse:h-10" onClick={changes.undo}>Undo</Button>
        <Button size="xs" variant="secondary" className="pointer-coarse:h-10" onClick={changes.keep}>Keep</Button>
      </>}
      {menu}
    </div>
    <div ref={watch} className="relative">
      <div className="aspect-video overflow-hidden rounded-lg bg-white shadow-sm ring-1 ring-foreground/12">
        {near && (old ? <SlideFrame key="before" deck={old.deck} index={old.index} picture={picture} />
          : <SlideFrame key="now" ref={frame} deck={deck} index={index} picture={picture} noted={noted} picked={picked?.place ?? null}
            pick={pick} edit={edit} onKey={onKey} onOverflow={setOver} />)}
      </div>
      {picked && !old && (
        <div role="group" aria-label="Marked on the slide" style={{ top: `min(${picked.bottom * 100}% + 6px, 100% - 44px)`, left: `min(${picked.left * 100}%, 100% - 17rem)` }}
          className="absolute z-10 flex gap-0.5 rounded-[10px] bg-popover p-[3px] text-[13px] text-popover-foreground shadow-lg ring-1 ring-foreground/12">
          <button type="button" className={action} onClick={comment}>Comment</button>
          {edit && picked.writable && <button type="button" className={action} title="Double-click the text" onClick={() => frame.current?.write(picked.place)}>Edit text</button>}
          <button type="button" className={action} onClick={attach}>Add to message</button>
        </div>
      )}
    </div>
  </>;
}

/** Slides far away are not drawn until they come near. */
function useNear() {
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (near) return;
    const watch = new IntersectionObserver((entries) => { if (entries.some(({ isIntersecting }) => isIntersecting)) setNear(true); }, { rootMargin: "800px" });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, [near]);
  return [near, box] as const;
}
