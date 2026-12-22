import { useEffect, useState } from "react";

import type { ThreadHit } from "../contracts/ThreadHit";

/** Shorter words are in almost every thread. */
const SHORTEST = 3;
const PAUSE_MS = 200;

/** Threads whose messages contain `term`, asked for when the typing pauses. */
export function useThreadSearch(term: string, search?: (words: string) => Promise<ThreadHit[]>) {
  const [found, setFound] = useState<{ term: string; hits: ThreadHit[]; failed?: boolean } | null>(null);
  const wanted = Boolean(search) && term.length >= SHORTEST;
  useEffect(() => {
    if (!search || !wanted) return;
    let active = true;
    const timer = window.setTimeout(() => {
      search(term).then(
        (hits) => { if (active) setFound({ term, hits }); },
        () => { if (active) setFound({ term, hits: [], failed: true }); },
      );
    }, PAUSE_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [search, term, wanted]);
  const current = wanted && found?.term === term ? found : null;
  return { hits: current?.hits ?? [], failed: Boolean(current?.failed), searching: wanted && !current };
}
