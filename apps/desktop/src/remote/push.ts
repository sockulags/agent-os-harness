import type { PushStatus } from "../contracts/PushStatus";
import type { Host } from "../host";
import { tabOnApple } from "./device";

const WORKER = "/sw.js";
/** The computer counts the app as open for 30 seconds after it last heard so. */
const STILL_OPEN = 15_000;

export type PushState = "on" | "off" | "denied" | "tab" | "unsupported";

export interface PushAccess {
  state(): Promise<PushState>;
  /** Asks for permission, so it must start in a tap. */
  enable(): Promise<PushState>;
  disable(): Promise<PushState>;
}

const supported = () =>
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const base64url = (bytes: ArrayBuffer | null) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes ?? new ArrayBuffer(0))))
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

/** This phone's own notifications. The browser holds the subscription and the computer a copy. */
export function remotePush({ call }: Host) {
  let timer: ReturnType<typeof setInterval> | undefined;

  const status = () => call<PushStatus>("push_status");
  const current = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  const share = (subscription: PushSubscription) => {
    const { endpoint, keys } = subscription.toJSON();
    return call("push_subscribe", { subscription: { endpoint, p256dh: keys?.p256dh, auth: keys?.auth } });
  };

  // While the app is on the screen, the computer sends nothing.
  const say = () => {
    const open = document.visibilityState === "visible";
    void call("push_open", { open }).catch(() => undefined);
    clearInterval(timer);
    timer = open ? setInterval(say, STILL_OPEN) : undefined;
  };
  const follow = (on: boolean) => {
    document.removeEventListener("visibilitychange", say);
    clearInterval(timer);
    if (!on) return;
    document.addEventListener("visibilitychange", say);
    say();
  };

  async function state(): Promise<PushState> {
    if (tabOnApple()) return "tab";
    if (!supported()) return "unsupported";
    if (Notification.permission === "denied") return "denied";
    const [subscription, { subscribed }] = await Promise.all([current(), status()]);
    return subscription && subscribed && Notification.permission === "granted" ? "on" : "off";
  }

  const access: PushAccess = {
    state,
    async enable() {
      if (tabOnApple()) return "tab";
      if (!supported()) return "unsupported";
      if (await Notification.requestPermission() !== "granted") return state();
      await navigator.serviceWorker.register(WORKER);
      const { pushManager } = await navigator.serviceWorker.ready;
      const { key } = await status();
      let subscription = await pushManager.getSubscription();
      // One made for another key would never receive anything.
      if (subscription && base64url(subscription.options.applicationServerKey) !== key) {
        await subscription.unsubscribe();
        subscription = null;
      }
      subscription ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await share(subscription);
      follow(true);
      return state();
    },
    async disable() {
      await call("push_unsubscribe");
      await (await current())?.unsubscribe();
      follow(false);
      return state();
    },
  };

  return {
    access,
    /** Brings both sides in step: the browser may have renewed its subscription or dropped it. */
    async start() {
      if (!supported() || !await navigator.serviceWorker.getRegistration()) return;
      await navigator.serviceWorker.register(WORKER);
      const subscription = Notification.permission === "granted" ? await current() : null;
      if (subscription) await share(subscription);
      else if ((await status()).subscribed) await call("push_unsubscribe");
      follow(Boolean(subscription));
    },
    stop: () => follow(false),
  };
}

/** A tapped notification opens its thread, also when the app is already running. */
export function onOpenThread(callback: (id: string) => void): () => void {
  // The address named the thread to start with. Loading the page again should not go back to it.
  const query = new URLSearchParams(location.search);
  if (query.has("thread")) {
    query.delete("thread");
    history.replaceState(null, "", location.pathname + (query.size ? `?${query}` : ""));
  }
  const workers = "serviceWorker" in navigator ? navigator.serviceWorker : null;
  const listener = ({ data }: MessageEvent<{ kind?: string; thread?: unknown } | null>) => {
    if (data?.kind === "open-thread" && typeof data.thread === "string") callback(data.thread);
  };
  workers?.addEventListener("message", listener);
  return () => workers?.removeEventListener("message", listener);
}
