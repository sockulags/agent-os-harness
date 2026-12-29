import { useEffect, useMemo, useRef, useState, type RefObject } from "react";

import type { FilesApi } from "@/files/buffer";
import { message } from "@/lib/utils";
import { WIDTH, type Slide } from "./deck";
import { around, freePlace, type Box } from "./geometry";
import { beside } from "./media";
import { boxOf, marginsOf, taken } from "./move";
import { addressOf, fitting, markup, mediaFolder, ready } from "./pictures";
import { appended, withAttribute, withStyle } from "./source";
import type { FrameHandle } from "./SlideFrame";

interface Options {
  api: FilesApi;
  thread: string;
  path: string;
  frame: RefObject<FrameHandle | null>;
  /** Changes the slide as it is by then: files take a while to come. */
  change(index: number, seen: Slide, make: (slide: Slide) => { source: string; mark: number }): void;
}

/** Pictures, film and sound: how a slide reads them, and how the user puts them there. */
export function useMedia({ api, thread, path, frame, change }: Options) {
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

  const add = (index: number, files: File[], at?: { x: number; y: number }) => {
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
      if (parts.length) latest.current(index, drawn.slide, (slide) => {
        const source = parts.reduce((source, part) => appended({ ...slide, source, places: grown(slide, source) }, part), slide.source);
        // In a browser alone, the slides stand under each other, and this one must hold what is placed on it.
        return { source: loose ? withStyle(source, slide.places[0]!, { position: "relative" }) : source, mark: slide.places.length + parts.length - 1 };
      });
      if (failed) throw failed;
    });
  };

  /** Another file in the same place and size. */
  const replace = (index: number, place: number, file: File) => {
    const drawn = frame.current?.drawn();
    const node = frame.current?.at(place);
    if (!drawn || !node) return;
    const { width, height } = boxOf(node);
    void run(async () => {
      const item = await keep(file);
      const kind = node.tagName === "IMG" ? "picture" : node.tagName === "VIDEO" ? "video" : "sound";
      if (item.kind !== kind) throw new Error(`Choose a ${kind} to put here.`);
      latest.current(index, drawn.slide, (slide) => {
        const at = slide.places[place];
        if (!at) return { source: slide.source, mark: 0 };
        const same = kind === "sound" || Math.abs(item.width / item.height / (width / height) - 1) < 0.01;
        // From the end of the element to its start, so that each place still holds.
        let source = withStyle(slide.source, at, { width: `${Math.round(width)}px`, height: `${Math.round(height)}px`, ...same ? {} : { "object-fit": fitting(item.name) } });
        source = withAttribute(source, tagged(source, at), "src", item.address);
        if (kind === "picture") source = withAttribute(source, tagged(source, at), "alt", "");
        return { source, mark: place };
      });
    });
  };
  return { ...load, add, replace, adding: adding > 0, trouble, calm: () => setTrouble(null) };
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
