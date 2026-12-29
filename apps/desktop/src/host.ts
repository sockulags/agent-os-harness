import { convertFileSrc, invoke } from "@tauri-apps/api/core";

import { plain, sentence } from "./lib/plain";
import type { MediaFile } from "./contracts/MediaFile";

/** How the UI reaches the Rust core: inside the app window, or over the network from a phone. */
export interface Host {
  call<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  upload(file: File): Promise<MediaFile>;
  /** Puts a file in a thread's folder as it is, and answers with the path it got. */
  put(thread: string, path: string, data: Blob): Promise<string>;
  listenTo<T = string>(event: string, callback: (payload: T) => void, ready?: () => void): () => void;
  /** The address of a file or an agent's page. */
  source(id: string, kind: "media" | "render"): string;
}

export function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** One header holds both. Each is encoded, so the slash between them is the only one. */
export const placeName = (thread: string, path: string) => `${encodeURIComponent(thread)}/${encodeURIComponent(path)}`;
/** This window shows slides on a second screen and nothing else. The app names it, or the page that opened it. */
export function forAudience(): boolean {
  if (!inTauri()) return new URLSearchParams(window.location.search).has("audience");
  const { metadata } = (window as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__ ?? {};
  return metadata?.currentWindow?.label === "audience";
}

let noted = "";
/** The page says it in plain words, so what the system said goes to the log. A page that asks again and again notes it once. */
function keep(command: string, failure: unknown): never {
  if (typeof failure === "string" && failure !== noted && plain(failure) !== sentence(failure.trim())) {
    noted = failure;
    invoke("report_ui_error", { message: `${command}: ${failure}` }).catch(() => undefined);
  }
  throw failure;
}

export const tauriHost: Host = {
  call: <T>(command: string, args?: Record<string, unknown>) => invoke<T>(command, args).catch((failure: unknown) => keep(command, failure)),
  upload: async (file) => {
    // The bytes go as the raw body; the name rides in a header, URI-encoded.
    return invoke<MediaFile>("save_attachment", new Uint8Array(await file.arrayBuffer()), {
      headers: { name: encodeURIComponent(file.name || "pasted.png") },
    });
  },
  put: async (thread, path, data) => invoke<string>("add_thread_file", new Uint8Array(await data.arrayBuffer()), { headers: { name: placeName(thread, path) } }),
  source: (id, kind) => convertFileSrc(id, kind),
  listenTo<T>(event: string, callback: (payload: T) => void, ready?: () => void) {
    let stop: (() => void) | null = null;
    let stopped = false;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<T>(event, (message) => callback(message.payload)).then((unlisten) => {
        if (stopped) unlisten();
        else { stop = unlisten; ready?.(); }
      }),
    );
    return () => {
      stopped = true;
      stop?.();
    };
  },
};
