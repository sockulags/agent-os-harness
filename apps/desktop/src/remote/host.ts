import { placeName, type Host } from "../host";
import type { MediaFile } from "../contracts/MediaFile";

/** The computer answers a ping at least every 15 seconds. */
const SILENCE = 25_000;
const RETRY = 2_000;
/** The old version may answer a last time before it closes. */
const CLOSING = 15_000;

export type Connection = "connected" | "away" | "unpaired";

/** Events that only say something changed. After a gap, each may have been missed. */
const PLAIN = ["automations-changed", "provider-versions-changed"];
const UNREACHABLE = "Could not reach your computer.";

/** Storage belongs to this address and port, unlike the cookie. The computer asks for both. */
const PROOF = "harness.remote.proof";
const proof = () => localStorage.getItem(PROOF) || "none";

/** Talks to Harness on the computer that served this page. */
export function remoteHost(options: { reload(): void } = { reload: () => location.reload() }) {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const states = new Set<(state: Connection) => void>();
  const reconnects = new Set<() => void>();
  let state: Connection = "away";
  let version: string | null = null;
  let source: EventSource | null = null;
  let heard = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const show = (next: Connection) => {
    if (state === next) return;
    state = next;
    for (const listener of states) listener(next);
  };
  let closing: ReturnType<typeof setTimeout> | undefined;
  let restarting: ((failure: Error) => void) | null = null;
  const missed = () => {
    for (const listener of reconnects) listener();
    for (const event of PLAIN) for (const listener of listeners.get(event) ?? []) listener(null);
  };
  /** Settles by itself only when the old version answers again. The new one reloads the page. */
  const updated = () => new Promise<never>((_, reject) => {
    restarting = reject;
    connect();
  });

  function subscribe(event: string) {
    source?.addEventListener(event, (message) => {
      heard = Date.now();
      const payload: unknown = JSON.parse((message as MessageEvent<string>).data);
      for (const listener of listeners.get(event) ?? []) listener(payload);
    });
  }

  function connect() {
    clearTimeout(retry);
    source?.close();
    const current = new EventSource("/api/events");
    source = current;
    heard = Date.now();
    current.addEventListener("hello", (message) => {
      heard = Date.now();
      const running = (message as MessageEvent<string>).data;
      // The computer was updated. Its new version brings its own page.
      if (version !== null && version !== running) return options.reload();
      version = running;
      show("connected");
      if (restarting) {
        clearTimeout(closing);
        closing = setTimeout(() => {
          // While it is away, the next answer starts this wait again.
          if (state !== "connected") return;
          restarting?.(new Error(`The computer still runs version ${running}. The update was not installed. Try again.`));
          restarting = null;
        }, CLOSING);
      }      // Also the first time: something may have changed while the page loaded.
      missed();
    });
    current.addEventListener("resync", missed);
    current.addEventListener("ping", () => { heard = Date.now(); });
    current.onerror = () => {
      if (source !== current) return;
      current.close();
      show("away");
      clearTimeout(retry);
      retry = setTimeout(() => void check(), RETRY);
    };
    for (const event of listeners.keys()) subscribe(event);
  }

  async function check() {
    const paired = await session();
    if (paired === false) show("unpaired");
    else connect();
  }

  // iOS freezes a web app in the background and may leave a dead stream behind.
  const wake = () => {
    if (document.visibilityState === "visible" && state !== "unpaired" && Date.now() - heard > SILENCE) connect();
  };

  async function request(command: string, body: BodyInit, headers: Record<string, string>) {
    let response: Response;
    try {
      response = await fetch("/api/call/" + command, {
        method: "POST", body, headers: { "x-harness": proof(), ...headers },
        // The app says that it leaves the screen just as it does.
        keepalive: command === "push_open",
      });
    } catch {
      // The app closes before it can answer.
      if (command === "restart_to_update") return updated();
      throw new Error(UNREACHABLE + " Check the thread before you send again.");
    }
    if (response.ok) return response.json() as Promise<unknown>;
    if (response.status === 422) throw await response.json();
    if (response.status === 401) {
      show("unpaired");
      throw new Error("This phone is no longer paired.");
    }
    // Tailscale answers for a computer where Harness is closed.
    if (command === "restart_to_update" && response.status === 502) return updated();
    throw new Error(response.status === 413 ? "The file is too large to send." : `${UNREACHABLE} (${response.status})`);
  }

  const host: Host = {
    call: <T>(command: string, args: Record<string, unknown> = {}) =>
      request(command, JSON.stringify(args), { "content-type": "application/json" }) as Promise<T>,
    upload: (file) => request("save_attachment", file, {
      "content-type": "application/octet-stream",
      name: encodeURIComponent(file.name || "photo.jpg"),
    }) as Promise<MediaFile>,
    put: (thread, path, data) => request("add_thread_file", data, { "content-type": "application/octet-stream", name: placeName(thread, path) }) as Promise<string>,
    source: (id, kind) => kind === "media"
      ? "/media?path=" + encodeURIComponent(id)
      : "/render/" + encodeURIComponent(id),
    listenTo<T>(event: string, callback: (payload: T) => void, ready?: () => void) {
      const listener = callback as (payload: unknown) => void;
      let known = listeners.get(event);
      if (!known) {
        listeners.set(event, known = new Set());
        subscribe(event);
      }
      known.add(listener);
      ready?.();
      return () => { known.delete(listener); };
    },
  };

  return {
    host,
    start() {
      connect();
      document.addEventListener("visibilitychange", wake);
      const timer = setInterval(wake, 5_000);
      return () => {
        clearInterval(timer);
        clearTimeout(retry);
        document.removeEventListener("visibilitychange", wake);
        source?.close();
      };
    },
    onState(callback: (state: Connection) => void) {
      states.add(callback);
      callback(state);
      return () => { states.delete(callback); };
    },
    onReconnect(callback: () => void) {
      reconnects.add(callback);
      return () => { reconnects.delete(callback); };
    },
  };
}

/** Whether this phone is paired; null when the computer did not answer. */
export async function session(): Promise<boolean | null> {
  try {
    const response = await fetch("/api/session", { headers: { "x-harness": proof() } });
    if (response.status === 401) return false;
    return response.ok ? true : null;
  } catch {
    return null;
  }
}

export async function pair(code: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch("/api/pair", {
      method: "POST",
      headers: { "x-harness": "1", "content-type": "application/json" },
      body: JSON.stringify({ code }),
    });
  } catch {
    throw new Error(UNREACHABLE + " Check that Tailscale is on.");
  }
  if (!response.ok) throw new Error(response.status === 403 ? await response.text() : UNREACHABLE);
  localStorage.setItem(PROOF, (await response.json() as { proof: string }).proof);
}
