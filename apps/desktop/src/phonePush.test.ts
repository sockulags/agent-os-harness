// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Host } from "./host";
import { onOpenThread, remotePush } from "./remote/push";

const KEY = "AQID";
const bytes = (...list: number[]) => new Uint8Array(list).buffer;

let subscribed = false;
let subscription: ReturnType<typeof made> | null = null;
let permission: NotificationPermission = "default";
let registered = false;
let visible: DocumentVisibilityState = "visible";
const call = vi.fn();
const worker = new EventTarget();

function made(key = bytes(1, 2, 3)) {
  return {
    options: { applicationServerKey: key },
    toJSON: () => ({ endpoint: "https://web.push.apple.com/a", keys: { p256dh: "p", auth: "a" } }),
    unsubscribe: vi.fn(async () => { subscription = null; return true; }),
  };
}
const pushManager = {
  getSubscription: async () => subscription,
  subscribe: vi.fn(async () => subscription = made()),
};
const registration = { pushManager };
const register = vi.fn(async () => { registered = true; return registration; });
const push = () => remotePush({ call } as unknown as Host);
const calls = () => call.mock.calls.map(([command]) => command as string);
const turn = (state: DocumentVisibilityState) => {
  visible = state;
  document.dispatchEvent(new Event("visibilitychange"));
};

let stop = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  subscribed = registered = false;
  subscription = null;
  permission = "default";
  visible = "visible";
  vi.clearAllMocks();
  call.mockImplementation(async (command: string) => {
    if (command === "push_subscribe") subscribed = true;
    if (command === "push_unsubscribe") subscribed = false;
    return command === "push_status" ? { key: KEY, subscribed } : null;
  });
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", {
    get permission() { return permission; },
    requestPermission: vi.fn(async () => permission),
  });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: Object.assign(worker, {
    register, ready: Promise.resolve(registration),
    getRegistration: async () => registered ? registration : undefined,
  }) });
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

it("subscribes with the computer's key, shares the keys, and takes both back", async () => {
  const { access, stop: end } = push();
  stop = end;
  permission = "granted";
  await expect(access.enable()).resolves.toBe("on");
  expect(register).toHaveBeenCalledWith("/sw.js");
  expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: KEY });
  expect(call).toHaveBeenCalledWith("push_subscribe", {
    subscription: { endpoint: "https://web.push.apple.com/a", p256dh: "p", auth: "a" },
  });
  await expect(access.disable()).resolves.toBe("off");
  expect(subscription).toBeNull();
  expect(subscribed).toBe(false);
});

it("replaces a subscription made for another computer key", async () => {
  const { access, stop: end } = push();
  stop = end;
  permission = "granted";
  const old = subscription = made(bytes(9));
  await expect(access.enable()).resolves.toBe("on");
  expect(old.unsubscribe).toHaveBeenCalled();
});

it("says why there are no notifications, and asks for nothing then", async () => {
  const { access } = push();
  permission = "denied";
  await expect(access.enable()).resolves.toBe("denied");
  expect(call).not.toHaveBeenCalled();
  vi.stubGlobal("PushManager", undefined);
  Reflect.deleteProperty(window, "PushManager");
  await expect(access.enable()).resolves.toBe("unsupported");
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
  await expect(access.state()).resolves.toBe("tab");
  expect(Notification.requestPermission).toHaveBeenCalledTimes(1);
  expect(register).not.toHaveBeenCalled();
});

it("registers nothing by itself and brings both sides in step when the app opens", async () => {
  const { start, stop: end } = push();
  stop = end;
  await start();
  expect(register).not.toHaveBeenCalled();
  expect(call).not.toHaveBeenCalled();
  // The browser renewed its subscription while the app was closed.
  registered = true;
  permission = "granted";
  subscription = made();
  await start();
  expect(calls()).toEqual(["push_subscribe", "push_open"]);
  // The user took the permission back in the phone's settings.
  permission = "denied";
  call.mockClear();
  await start();
  expect(calls()).toEqual(["push_status", "push_unsubscribe"]);
});

it("tells the computer while the app is on the screen, and when it leaves", async () => {
  registered = true;
  permission = "granted";
  subscription = made();
  const { start, stop: end } = push();
  stop = end;
  await start();
  call.mockClear();
  vi.advanceTimersByTime(15_000);
  expect(call.mock.calls).toEqual([["push_open", { open: true }]]);
  turn("hidden");
  expect(call).toHaveBeenLastCalledWith("push_open", { open: false });
  vi.advanceTimersByTime(60_000);
  expect(call).toHaveBeenCalledTimes(2);
  turn("visible");
  expect(call).toHaveBeenLastCalledWith("push_open", { open: true });
});

it("opens the thread of a tapped notification and forgets it in the address", () => {
  history.replaceState(null, "", "/?thread=t0&restore");
  const opened: string[] = [];
  const end = onOpenThread(id => opened.push(id));
  expect(location.search).toBe("?restore=");
  worker.dispatchEvent(new MessageEvent("message", { data: { kind: "open-thread", thread: "t1" } }));
  worker.dispatchEvent(new MessageEvent("message", { data: { kind: "other", thread: "t2" } }));
  end();
  worker.dispatchEvent(new MessageEvent("message", { data: { kind: "open-thread", thread: "t3" } }));
  expect(opened).toEqual(["t1"]);
  history.replaceState(null, "", "/");
});
