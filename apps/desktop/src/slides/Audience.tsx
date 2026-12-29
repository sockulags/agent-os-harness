import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { IconMaximize } from "@tabler/icons-react";

import type { AudienceSays } from "@/contracts/AudienceSays";
import type { SlidePlace } from "@/contracts/SlidePlace";
import { inTauri } from "@/host";
import { cn, message } from "@/lib/utils";
import { HEIGHT, readDeck, WIDTH, type Deck } from "./deck";
import { useAwake, useMoves } from "./gestures";
import { follow } from "./line";
import { Stage } from "./Stage";

interface Waiting { promise: Promise<string>; done(address: string | null): void }

function Audience() {
  const [now, setNow] = useState<{ deck: Deck | null; place: SlidePlace } | null>(null);
  const [problem, setProblem] = useState("");
  const say = useRef<(says: AudienceSays) => void>(() => {});
  const pictures = useRef(new Map<string, Waiting>());
  const [picture] = useState(() => (path: string) => {
    const known = pictures.current.get(path);
    if (known) return known.promise;
    let done: Waiting["done"] = () => {};
    const promise = new Promise<string>((resolve, reject) => {
      done = (address) => {
        if (address !== null) return resolve(address);
        // It may be added before the slide is drawn again.
        pictures.current.delete(path);
        reject(new Error("There is no such picture."));
      };
    });
    pictures.current.set(path, { promise, done });
    say.current({ type: "picture", path });
    return promise;
  });
  useEffect(() => {
    follow((show) => {
      if (show.type === "picture") return pictures.current.get(show.path)?.done(show.address);
      const { html, place } = show;
      setNow((before) => ({ deck: html === null ? before?.deck ?? null : readDeck(html), place }));
    }).then((answer) => { say.current = answer; }, (reason: unknown) => setProblem(message(reason)));
  }, []);
  useAwake();
  const { busy, on } = useMoves((forward) => say.current({ type: "move", forward }));
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    event.preventDefault();
    say.current(event.key === "Escape" ? { type: "closed" } : { type: "key", key: event.key, shift: event.shiftKey });
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
  const [full, setFull] = useState(inTauri());
  useEffect(() => {
    if (inTauri()) return;
    const change = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  return (
    <main aria-label="Slides" {...on} className={cn("fixed inset-0 grid touch-none place-items-center overflow-hidden bg-black text-white select-none", !busy && "cursor-none")}>
      {problem ? <p role="alert" className="text-sm">{problem}</p> : now?.deck && now.deck.slides.length > 0 && (
        <div style={{ width: `min(100vw, calc(100vh * ${WIDTH / HEIGHT}))` }}><Stage deck={now.deck} place={now.place} picture={picture} /></div>
      )}
      {!full && busy && (
        <button type="button" className="absolute right-5 bottom-5 flex h-10 items-center gap-2 rounded-full bg-black/75 px-4 text-sm ring-1 ring-white/20 hover:bg-neutral-800"
          onClick={(event) => { event.stopPropagation(); void document.documentElement.requestFullscreen?.().catch(() => undefined); }}>
          <IconMaximize className="size-4.5" />Fill the screen
        </button>
      )}
    </main>
  );
}

export function start(root: HTMLElement) {
  document.title = "Slides";
  createRoot(root).render(<Audience />);
}
