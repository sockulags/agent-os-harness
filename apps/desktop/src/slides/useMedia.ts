import { useEffect, useMemo, useRef, useState, type RefObject } from "react";

import type { FilesApi } from "@/files/buffer";
import type { FilePaneProps } from "@/files/FilePane";
import { message } from "@/lib/utils";
import { WIDTH, type Slide } from "./deck";
import { around, freePlace, type Box } from "./geometry";
import { beside } from "./media";
import { boxOf, marginsOf, taken } from "./move";
import { addressOf, fitting, markup, mediaFolder, ready } from "./pictures";
import { appended, shape, withAttribute, withStyle } from "./source";
import type { FrameHandle } from "./SlideFrame";

interface Options extends Pick<FilePaneProps, "onThreadChanged"> {
  api: FilesApi;
  thread: string;
  path: string;
  frame: RefObject<FrameHandle | null>;
  /** Changes the slide as it is by then: files take a while to come. */
  change(seen: Slide, make: (slide: Slide) => { source: string; mark: number }): void;
}

const QUIET = 1000;

/** Pictures, film and sound: how a slide reads them, and how the user puts them there. */
export function useMedia({ api, thread, path, frame, onThreadChanged, change }: Options) {
  const known = useRef(new Map<string, Promise<string>>());
  const load = useMemo(() => {
    const from = (read: "picture" | "play") => (name: string) => {
      const inside = beside(path, name);
      const found = known.current.get(inside);
      if (found) return found;
      const loading = api[read](thread, inside);
      known.current.set(inside, loading);
      // The agent may add the picture after the slide that shows it.
      loading.catch(() => known.current.delete(inside));
      return loading;
    };
    return { picture: from("picture"), media: from("play") };
  }, [api, thread, path]);

  // The agent may draw a picture anew under the same name.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const renew = async () => {
      const old = [...known.current];
      known.current.clear();
      const images = [...frame.current?.drawn()?.node.querySelectorAll("img") ?? []];
      for (const [inside, loading] of old) {
        const before = await loading.catch(() => null);
        const shown = before === null ? [] : images.filter((image) => image.getAttribute("src") === before);
        if (!shown.length || known.current.has(inside)) continue;
        const fresh = api.picture(thread, inside);
        known.current.set(inside, fresh);
        await fresh.then((address) => { if (address !== before) for (const image of shown) image.src = address; }, () => known.current.delete(inside));
      }
    };
    // While the agent is at work, one thing follows another. The pictures wait until it is quiet.
    const later = () => { clearTimeout(timer); timer = setTimeout(() => void renew(), QUIET); };
    const stop = onThreadChanged?.((id) => { if (id === thread) later(); });
    window.addEventListener("focus", later);
    return () => {
      clearTimeout(timer);
      stop?.();
      window.removeEventListener("focus", later);
    };
  }, [api, thread, frame, onThreadChanged]);

  const [adding, setAdding] = useState(0);
  const [trouble, setTrouble] = useState<string | null>(null);
  const latest = useRef(change);
  useEffect(() => { latest.current = change; });

  const run = async (work: () => Promise<void>) => {
    setTrouble(null);
    setAdding((count) => count + 1);
    try { await work(); } catch (reason) { setTrouble(message(reason)); } finally { setAdding((count) => count - 1); }
  };
  const keep = async (file: File) => {
    const item = await ready(file);
    const put = await api.put(thread, `${mediaFolder(path)}/${item.name}`, item.data);
    return { ...item, address: addressOf(path, put) };
  };

  const add = (files: File[], at?: { x: number; y: number }) => {
    const drawn = frame.current?.drawn();
    if (!drawn || !files.length) return;
    // Where there is room is decided while the slide is seen.
    const margins = marginsOf(drawn.node);
    const full = taken(drawn.node);
    const loose = drawn.node.ownerDocument.defaultView!.getComputedStyle(drawn.node).position === "static";
    void run(async () => {
      const parts: string[] = [];
      let failed: unknown = null;
      for (const [count, file] of files.entries()) {
        try {
          const { kind, address, width, height } = await keep(file);
          const size = kind === "sound" ? { width, height } : { width: Math.min(width, WIDTH / 2), height: Math.min(width, WIDTH / 2) * height / width };
          const box: Box = at ? around(size, { x: at.x + count * 32, y: at.y + count * 32 }) : freePlace(size, margins, full);
          full.push(box);
          parts.push(markup(kind, address, box));
        } catch (reason) { failed ??= reason; }
      }
      if (parts.length) latest.current(drawn.slide, (slide) => {
        const source = parts.reduce((source, part) => appended({ ...slide, source, places: grown(slide, source) }, part), slide.source);
        // In a browser alone, the slides stand under each other, and this one must hold what is placed on it.
        return { source: loose ? withStyle(source, slide.places[0]!, { position: "relative" }) : source, mark: slide.places.length + parts.length - 1 };
      });
      if (failed) throw failed;
    });
  };

  /** Another file in the same place and size. */
  const replace = (place: number, file: File) => {
    const drawn = frame.current?.drawn();
    const node = frame.current?.at(place);
    if (!drawn || !node) return;
    const { width, height } = boxOf(node);
    void run(async () => {
      const item = await keep(file);
      const kind = node.tagName === "IMG" ? "picture" : node.tagName === "VIDEO" ? "video" : "sound";
      if (item.kind !== kind) throw new Error(`Choose a ${kind} to put here.`);
      latest.current(drawn.slide, (slide) => {
        const mark = placeNow(drawn.slide, place, slide);
        const at = slide.places[mark];
        if (!at) throw new Error("What you chose to replace is no longer on the slide.");
        const same = kind === "sound" || Math.abs(item.width / item.height / (width / height) - 1) < 0.01;
        // From the end of the element to its start, so that each place still holds.
        let source = withStyle(slide.source, at, { width: `${Math.round(width)}px`, height: `${Math.round(height)}px`, ...same ? {} : { "object-fit": fitting(item.name) } });
        source = withAttribute(source, tagged(source, at), "src", item.address);
        if (kind === "picture") source = withAttribute(source, tagged(source, at), "alt", "");
        return { source, mark };
      });
    });
  };
  return { ...load, add, replace, adding: adding > 0, trouble, tell: setTrouble, calm: () => setTrouble(null) };
}

/** The number that an element has now, or -1 when it is no longer there. */
function placeNow(old: Slide, place: number, now: Slide) {
  const read = (slide: Slide, at: number) => { const { from, to } = slide.places[at]!; return slide.source.slice(from, to); };
  const element = read(old, place);
  if (now.places[place] && read(now, place) === element) return place;
  const same = now.places.flatMap((_, at) => read(now, at) === element ? [at] : []);
  if (same.length) return same.sort((a, b) => Math.abs(a - place) - Math.abs(b - place))[0]!;
  // It may have been moved or given another size.
  return shape(old) === shape(now) ? place : -1;
}

/** The slide's own place after things were put last in it. */
function grown(slide: Slide, source: string) {
  const [first, ...rest] = slide.places;
  const more = source.length - slide.source.length;
  return [{ ...first!, to: first!.to + more, inner: [first!.inner[0], first!.inner[1] + more] as [number, number] }, ...rest];
}

/** The place of an element whose opening tag has another length now. */
function tagged(source: string, place: Slide["places"][number]) {
  const find = /<(?:"[^"]*"|'[^']*'|[^>"'])*>/y;
  find.lastIndex = place.from;
  const tag = find.exec(source)![0];
  return { ...place, inner: [place.from + tag.length, place.inner[1]] as [number, number] };
}
