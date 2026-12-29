import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import type { AudienceSays } from "@/contracts/AudienceSays";
import type { SlidePlace } from "@/contracts/SlidePlace";
import type { Deck } from "./deck";
import { openLine, type Line } from "./line";
import { withoutNotes } from "./notes";

interface Options {
  deck: Deck;
  place: SlidePlace;
  picture(path: string): Promise<string>;
  media(path: string): Promise<string>;
  hear(says: Extract<AudienceSays, { type: "key" | "move" }>): void;
  closed(): void;
}

/** The slides in a window of their own, on the screen that the audience sees. */
export function useAudience({ deck, place, picture, media, hear, closed }: Options) {
  const [line, setLine] = useState<Line | null>(null);
  const current = useRef<Line | null>(null);
  const run = useRef(0);
  const sent = useRef<Deck | null>(null);
  const show = (to: Line) => {
    to.tell({ type: "slide", html: sent.current === deck ? null : withoutNotes(deck), place });
    sent.current = deck;
  };
  const answer = (says: AudienceSays) => {
    const to = current.current;
    if (says.type === "closed") return closed();
    if (says.type === "key" || says.type === "move") return hear(says);
    if (!to) return;
    if (says.type === "ready") {
      sent.current = null;
      return show(to);
    }
    const { type, path } = says;
    const reply = (address: string | null) => to.tell({ type, path, address });
    (type === "picture" ? picture : media)(path).then(reply, () => reply(null));
  };
  const latest = useRef(answer);
  useLayoutEffect(() => { latest.current = answer; });
  const update = useEffectEvent(() => { if (line) show(line); });
  useEffect(() => { update(); }, [line, deck, place]);
  useEffect(() => () => {
    run.current++;
    current.current?.close();
    current.current = null;
  }, []);
  return {
    line,
    /** Says whether the audience has its own window now. */
    async open(asked: boolean) {
      const mine = run.current;
      // React's strict mode closes the first presentation at once, and nothing must open for that one.
      await null;
      if (current.current || mine !== run.current) return true;
      const next = await openLine((says) => latest.current(says), asked);
      if (!next) return false;
      if (mine !== run.current) { next.close(); return true; }
      current.current = next;
      setLine(next);
      return true;
    },
  };
}
