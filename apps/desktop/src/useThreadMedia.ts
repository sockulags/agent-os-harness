import { message } from "@/lib/utils";
import { useMemo } from "react";
import type { Api } from "./api";

export function useThreadMedia(api: Api, setError: (message: string) => void) {
  return useMemo(
    () => ({
      src: (path: string) => api.mediaSrc(path),
      previewHtml: (thread: string, path: string) => api.previewHtml(thread, path),
      open: (path: string) => void api.openMedia(path).catch((failure: unknown) => setError(message(failure))),
      reveal: (path: string) => void api.revealMedia(path).catch((failure: unknown) => setError(message(failure))),
    }),
    [api, setError],
  );
}
