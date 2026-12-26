import { totals, type Sample } from "./pages/ResourceHistory";
import { message } from "@/lib/utils";
import { useState, useCallback, useEffect, useRef } from "react";
import type { Api } from "./api";
import type { Resources } from "./contracts/Resources";

export function useResources(api: Api, onResources: boolean, setError: (text: string) => void) {
  const request = useRef<symbol | null>(null);
  const active = useRef(false);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [resources, setResources] = useState<Resources | null>(null);
  const sampleResources = useCallback(
    async () => {
      if (!active.current) return null;
      const id = Symbol();
      request.current = id;
      return api.resources().then(
        (loaded) => {
          if (id !== request.current) return loaded.sampleSeconds;
          const sample = { ...totals(loaded), time: Date.now() };
          setSamples(previous => [...previous.slice(-59), sample]);
          setResources(loaded);
          return loaded.sampleSeconds;
        },
        (failure: unknown) => {
          if (id === request.current) setError(message(failure));
          return null;
        },
      );
    },
    [api, setError],
  );
  useEffect(() => {
    if (!onResources) return;
    active.current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current = true;
    const next = () =>
      void sampleResources().then((seconds) => {
        if (current && seconds) timer = setTimeout(next, seconds * 1000);
      });
    next();
    return () => {
      active.current = false;
      request.current = null;
      current = false;
      if (timer) clearTimeout(timer);
    };
  }, [onResources, sampleResources]);

  return { resources, samples, sampleResources };
}
