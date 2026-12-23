import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";

import type { PushMessage } from "./contracts/PushMessage";

const source = readFileSync("public/sw.js", "utf8");

type Handler = (event: Record<string, unknown>) => void;
const handlers = new Map<string, Handler>();
const showNotification = vi.fn(async () => undefined);
const openWindow = vi.fn(async () => null);
let clients: { visibilityState: string; focus(): Promise<unknown>; postMessage(data: unknown): void }[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  handlers.clear();
  clients = [];
  const scope = {
    addEventListener: (name: string, handler: Handler) => handlers.set(name, handler),
    registration: { showNotification },
    clients: { matchAll: async () => clients, openWindow, claim: async () => undefined },
    skipWaiting: async () => undefined,
  };
  new Function("self", source)(scope);
});

async function fire(name: string, event: Record<string, unknown>) {
  let work: unknown;
  handlers.get(name)!({ ...event, waitUntil: (promise: unknown) => { work = promise; } });
  await work;
}
const pushed = (message: PushMessage) => fire("push", { data: { json: () => message } });
const tapped = async (thread: string | null) => {
  const close = vi.fn();
  await fire("notificationclick", { notification: { close, data: { thread } } });
  expect(close).toHaveBeenCalled();
};

it("handles no requests, so nothing is served from a cache", () => {
  expect([...handlers.keys()].sort()).toEqual(["activate", "install", "notificationclick", "push"]);
});

it("says what happened in the thread, once for each thread", async () => {
  await pushed({ title: "Fix the build", kind: "answer", thread: "t1" });
  expect(showNotification).toHaveBeenCalledWith("Fix the build", expect.objectContaining({
    body: "Needs your answer", tag: "t1", silent: false, data: { thread: "t1" },
  }));
  await pushed({ title: "Pull request #3 needs you", kind: "problem", thread: null });
  expect(showNotification).toHaveBeenLastCalledWith("Pull request #3 needs you", expect.objectContaining({
    body: "Hit a problem", tag: "harness",
  }));
});

it("always shows something, as iOS requires, but quietly while the app is open", async () => {
  await fire("push", { data: null });
  expect(showNotification).toHaveBeenLastCalledWith("Harness", expect.objectContaining({ body: "Something needs you" }));
  clients = [{ visibilityState: "visible", focus: async () => null, postMessage: () => undefined }];
  await pushed({ title: "a", kind: "finished", thread: "t1" });
  expect(showNotification).toHaveBeenLastCalledWith("a", expect.objectContaining({ silent: true }));
});

it("opens the thread in the running app or in a new window", async () => {
  await tapped("a b");
  expect(openWindow).toHaveBeenCalledWith("/?thread=a%20b");
  await tapped(null);
  expect(openWindow).toHaveBeenLastCalledWith("/");
  openWindow.mockClear();
  const postMessage = vi.fn();
  clients = [{ visibilityState: "hidden", focus: async () => clients[0], postMessage }];
  await tapped("t1");
  expect(postMessage).toHaveBeenCalledWith({ kind: "open-thread", thread: "t1" });
  expect(openWindow).not.toHaveBeenCalled();
});
