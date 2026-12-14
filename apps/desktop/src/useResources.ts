import { useState, useCallback, useEffect } from "react";
import type { Api } from "./api";
import type { Resources } from "./contracts/Resources";

export function useResources(api: Api, onResources: boolean, setError: (text: string) => void) {
  const [resources, setResources] = useState<Resources | null>(null);
  const sampleResources = useCallback(
    () =>
      api.resources().then(
        (loaded) => {
          setResources(loaded);
          return loaded.sampleSeconds;
        },
        (failure: unknown) => {
          setError(failure instanceof Error ? failure.message : String(failure));
          return null;
        },
      ),
    [api, setError],
  );
  useEffect(() => {
    if (!onResources) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current = true;
    const next = () =>
      void sampleResources().then((seconds) => {
        if (current && seconds) timer = setTimeout(next, seconds * 1000);
      });
    next();
    return () => {
      current = false;
      if (timer) clearTimeout(timer);
    };
  }, [onResources, sampleResources]);

  return { resources, sampleResources };
}
