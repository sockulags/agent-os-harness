import { convertFileSrc, invoke } from "@tauri-apps/api/core";

import type { MediaFile } from "./contracts/MediaFile";

/** How the UI reaches the Rust core: inside the app window, or over the network from a phone. */
export interface Host {
  call<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  upload(file: File): Promise<MediaFile>;
  listenTo<T = string>(event: string, callback: (payload: T) => void, ready?: () => void): () => void;
  /** The address of a file or an agent's page. */
  source(id: string, kind: "media" | "render"): string;
}

export function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const tauriHost: Host = {
  call: (command, args) => invoke(command, args),
  upload: async (file) => {
    // The bytes go as the raw body; the name rides in a header, URI-encoded.
    return invoke<MediaFile>("save_attachment", new Uint8Array(await file.arrayBuffer()), {
      headers: { name: encodeURIComponent(file.name || "pasted.png") },
    });
  },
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
