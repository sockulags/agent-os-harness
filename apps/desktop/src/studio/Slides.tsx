import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import { IconArrowBackUp, IconArrowForwardUp, IconChevronDown, IconChevronLeft, IconChevronRight, IconChevronUp, IconCopy, IconLayout, IconPalette, IconPlayerPlay, IconPlus, IconTrash, IconX } from "@tabler/icons-react";
import { layouts, slide, themes, type Deck, type Slide } from "./model";
import { design, numberLabel } from "./slideDesign";

type Props = { deck: Deck & { title: string }; update(deck: Props["deck"]): void; locked: boolean };
type Frame = { deck: Props["deck"]; at: number };

function Canvas({ deck, at, edit }: Frame & { edit?(change: Partial<Slide>): void }) {
  const item = deck.slides[at]!;
  const style = design(deck.theme, item);
  const editable = !!edit;
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = box.current!;
    const fit = () => {
      if (!node.clientWidth) return;
      let scale = 1;
      do {
        node.style.setProperty("--fit", String(scale));
        if (node.scrollHeight <= node.clientHeight) break;
        scale *= .91;
      } while (scale > .08);
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, [item.title, item.body, item.layout, editable]);
  return <div className="slide-canvas" style={{ backgroundImage: `url("${style.art}")`, color: style.color, backgroundColor: style.background }}>
    <div className="slide-number">{numberLabel(at, deck.slides.length)}</div>
    <div className="slide-copy" ref={box} style={{ width: style.width + "%" }}>
      {(["title", "body"] as const).map(field => {
        const fontSize = `calc(${field === "title" ? style.titleSize : style.bodySize}cqw * var(--fit, 1))`;
        const props = { className: "slide-" + field, style: { "--size": fontSize } as CSSProperties };
        return edit
          ? <textarea key={field} {...props} aria-label={"Slide " + field}
              placeholder={field === "title" ? "Slide title" : "Add text"} rows={1}
              value={item[field]} onChange={event => edit({ [field]: event.target.value })} />
          : <div key={field} {...props}>{item[field]}</div>;
      })}
    </div>
  </div>;
}

export function Slides({ deck, update, locked }: Props) {
  const [at, go] = useState(0);
  const [presenting, present] = useState(false);
  const stage = useRef<HTMLDialogElement>(null);
  const history = useRef<{ past: Frame[]; future: Frame[]; field?: string; time?: number }>({ past: [], future: [] });
  const { past, future } = history.current;
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    strip.current?.querySelector('[aria-current=true]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [at]);
  const { slides, theme } = deck;
  const item = slides[at]!;
  const last = slides.length - 1;

  function commit(next: Props["deck"], position = at, field?: string) {
    const h = history.current;
    const now = Date.now();
    if (!field || field !== h.field || now - (h.time ?? 0) > 700) {
      past.push({ deck, at });
      if (past.length > 100) past.shift();
    }
    h.field = field;
    h.time = now;
    future.length = 0;
    update(next);
    go(position);
  }
  function restore(from: Frame[], to: Frame[]) {
    const previous = from.pop();
    if (!previous) return;
    to.push({ deck, at });
    history.current.field = undefined;
    update({ ...previous.deck, title: deck.title });
    go(previous.at);
  }
  function change(patch: Partial<Slide>) {
    commit({ ...deck, slides: slides.map((s, i) => i === at ? { ...s, ...patch } : s) }, at, at + Object.keys(patch)[0]!);
  }
  function insert(value: Slide) {
    commit({ ...deck, slides: [...slides.slice(0, at + 1), value, ...slides.slice(at + 1)] }, at + 1);
  }
  function move(to: number) {
    const next = [...slides];
    next.splice(at, 1);
    next.splice(to, 0, item);
    commit({ ...deck, slides: next }, to);
  }

  return <div className="slide-workspace" onKeyDown={event => {
    if (locked || presenting || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z") return;
    event.preventDefault();
    if (event.shiftKey) restore(future, past);
    else restore(past, future);
  }}>
    <div className="studio-tools">
      {!locked && <>
        <button title="Undo" disabled={!past.length} onClick={() => restore(past, future)}><IconArrowBackUp /></button>
        <button title="Redo" disabled={!future.length} onClick={() => restore(future, past)}><IconArrowForwardUp /></button>
        <label><IconPalette />Theme
          <select aria-label="Theme" value={theme} onChange={e => commit({ ...deck, theme: e.target.value as Deck["theme"] })}>
            {Object.keys(themes).map(name => <option key={name}>{name}</option>)}
          </select>
        </label>
        <label><IconLayout />Layout
          <select aria-label="Layout" value={item.layout} onChange={e => change({ layout: e.target.value as Slide["layout"] })}>
            {layouts.map(name => <option key={name}>{name}</option>)}
          </select>
        </label>
        <button title="Move earlier" disabled={!at} onClick={() => move(at - 1)}><IconChevronUp /></button>
        <button title="Move later" disabled={at === last} onClick={() => move(at + 1)}><IconChevronDown /></button>
        <button title="Duplicate slide" onClick={() => insert({ ...item })}><IconCopy /></button>
        <button title="Delete slide" disabled={!last}
          onClick={() => commit({ ...deck, slides: slides.filter(s => s !== item) }, Math.min(last - 1, at))}><IconTrash /></button>
      </>}
      <button className="primary ml-auto" onClick={() => { present(true); stage.current?.showModal(); }}><IconPlayerPlay /> Present</button>
    </div>
    <div className="slide-area">
      <div className="slide-strip" ref={strip}>
        {slides.map((s, i) => <button key={i} aria-label={"Slide " + (i + 1)} title={s.title} aria-current={at === i}
          onClick={() => go(i)}><span>{i + 1}</span><Canvas deck={deck} at={i} /></button>)}
        {!locked && <button className="outlined" onClick={() => insert(slide())}><IconPlus /> Add slide</button>}
      </div>
      <div className="slide-stage">
        <Canvas deck={deck} at={at} edit={locked ? undefined : change} />
        <label>Speaker notes
          <textarea value={item.notes} readOnly={locked} rows={2} placeholder="Add speaker notes…"
            onChange={event => change({ notes: event.target.value })} />
        </label>
      </div>
    </div>
    <dialog ref={stage} className="slide-show" aria-label="Presentation" onClose={() => present(false)}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "ArrowRight" || event.key === " ") { event.preventDefault(); go(Math.min(at + 1, last)); }
        if (event.key === "ArrowLeft") go(Math.max(at - 1, 0));
      }}>
      {presenting && <>
        <Canvas deck={deck} at={at} />
        <div>
          <button title="Previous slide" disabled={!at} onClick={() => go(at - 1)}><IconChevronLeft /></button>
          {at + 1} / {slides.length}
          <button title="Next slide" disabled={at === last} onClick={() => go(at + 1)}><IconChevronRight /></button>
          <button title="Exit presentation" onClick={() => stage.current?.close()}><IconX /></button>
        </div>
      </>}
    </dialog>
  </div>;
}
