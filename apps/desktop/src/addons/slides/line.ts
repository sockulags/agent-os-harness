import { invoke } from "@tauri-apps/api/core";

import type { AudienceSays } from "@/contracts/AudienceSays";
import type { AudienceShow } from "@/contracts/AudienceShow";
import { inTauri, tauriHost } from "@/host";

/** What joins the speaker's window with the one for the audience. */
export interface Line {
  tell(show: AudienceShow): void;
  /** Lets the two change screens, where the app can place its windows. */
  turn: (() => Promise<void>) | null;
  close(): void;
}
type Hear = (says: AudienceSays) => void;

/** Commands run beside each other, and an old slide must never land on a newer one. */
function inOrder() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const next = last.then(work);
    last = next.catch(() => undefined);
    return next;
  };
}
const windows = inOrder();

async function tauriLine(hear: Hear): Promise<Line | null> {
  const say = inOrder();
  let stop = () => {};
  await new Promise<void>((ready) => { stop = tauriHost.listenTo<AudienceSays>("audience", hear, ready); });
  const close = () => {
    stop();
    void windows(() => invoke("close_audience")).catch(() => undefined);
  };
  try {
    if (!await windows(() => invoke<boolean>("open_audience"))) { stop(); return null; }
  } catch (reason) {
    close();
    throw reason;
  }
  return {
    tell(show) {
      const send = () => invoke("tell_audience", { show });
      // A large picture does not hold up the slides.
      void (show.type === "picture" ? send() : say(send)).catch(() => undefined);
    },
    turn: () => windows(() => invoke("turn_audience")),
    close,
  };
}

/** Chromium knows the other screens. The types do not, since other browsers have none of it. */
interface Screens { isExtended?: boolean }
interface Details { screens: { isPrimary: boolean; availLeft: number; availTop: number; availWidth: number; availHeight: number }[] }

async function otherScreen() {
  if (!(window.screen as Screens).isExtended) return null;
  const { getScreenDetails } = window as { getScreenDetails?(): Promise<Details> };
  const details = await getScreenDetails?.call(window).catch(() => null);
  return details?.screens.find(({ isPrimary }) => !isPrimary) ?? null;
}

const channel = (id: string) => new BroadcastChannel(`squad-audience-${id}`);

/** `asked` is when the user wants the window, also without a second screen to put it on. */
async function browserLine(hear: Hear, asked: boolean): Promise<Line | null> {
  if (!canOpen()) return null;
  const place = await otherScreen();
  if (!place && !asked) return null;
  const id = crypto.randomUUID();
  const bus = channel(id);
  const at = place ? `left=${place.availLeft},top=${place.availTop},width=${place.availWidth},height=${place.availHeight}` : "width=960,height=540";
  const popup = window.open(`${location.pathname}?audience=${id}`, "squad-audience", `popup,${at}`);
  if (!popup) { bus.close(); return null; }
  bus.onmessage = ({ data }) => hear(data as AudienceSays);
  // A window that crashes says nothing.
  const look = setInterval(() => { if (popup.closed) hear({ type: "closed" }); }, 1000);
  const shut = () => popup.close();
  window.addEventListener("pagehide", shut);
  return {
    tell: (show) => bus.postMessage(show),
    turn: null,
    close() {
      clearInterval(look);
      window.removeEventListener("pagehide", shut);
      bus.close();
      popup.close();
    },
  };
}

/** A phone has no room for a second window. */
export const canOpen = () => inTauri() || (typeof BroadcastChannel !== "undefined" && (window.matchMedia?.("(pointer: fine)").matches ?? false));

/** Opens the window for the audience. Null when there is no other screen for it. */
export const openLine = (hear: Hear, asked: boolean) => inTauri() ? tauriLine(hear) : browserLine(hear, asked);

/** The audience's end of it. */
export async function follow(show: (show: AudienceShow) => void): Promise<Hear> {
  if (inTauri()) {
    const { Channel } = await import("@tauri-apps/api/core");
    const say = inOrder();
    await invoke("audience_follow", { channel: new Channel<AudienceShow>(show) });
    return (says) => void say(() => invoke("audience_say", { says })).catch(() => undefined);
  }
  const bus = channel(new URLSearchParams(location.search).get("audience") ?? "");
  bus.onmessage = ({ data }) => show(data as AudienceShow);
  window.addEventListener("pagehide", () => bus.postMessage({ type: "closed" } satisfies AudienceSays));
  bus.postMessage({ type: "ready" } satisfies AudienceSays);
  return (says) => {
    if (says.type === "closed") window.close();
    else bus.postMessage(says);
  };
}
