// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Trust } from "./contracts/Trust";
import { remoteApi } from "./remote/api";
import { remoteHost } from "./remote/host";

class Source extends EventTarget {
  static all: Source[] = [];
  onerror: (() => void) | null = null;
  closed = false;
  constructor(public url: string) { super(); Source.all.push(this); }
  close() { this.closed = true; }
  say(event: string, data: string) { this.dispatchEvent(new MessageEvent(event, { data })); }
}
const latest = () => Source.all.at(-1)!;
const fetching = vi.fn<typeof fetch>();
let stop = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.setItem("harness.remote.proof", "p1");
  Source.all = [];
  fetching.mockReset();
  vi.stubGlobal("EventSource", Source);
  vi.stubGlobal("fetch", fetching);
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function connected(reload = () => {}) {
  const remote = remoteHost({ reload });
  const states: string[] = [];
  remote.onState(state => states.push(state));
  stop = remote.start();
  latest().say("hello", "1.0.0");
  return { remote, states };
}

it("runs commands with the header other sites cannot send, and passes on refusals", async () => {
  const { remote } = connected();
  const api = remoteApi(remote);
  fetching.mockResolvedValueOnce(Response.json("standard" satisfies Trust));
  await expect(api.defaultTrust()).resolves.toBe("standard");
  const [url, options] = fetching.mock.calls[0]!;
  expect(url).toBe("/api/call/default_trust");
  expect(options?.headers).toMatchObject({ "x-harness": "p1" });
  fetching.mockResolvedValueOnce(Response.json("Too long", { status: 422 }));
  await expect(api.renameThread("a", "b")).rejects.toBe("Too long");
  fetching.mockRejectedValueOnce(new TypeError("Load failed"));
  await expect(api.sendMessage("a", "b", [])).rejects.toThrow("Check the thread before you send again");
  expect(api.phone).toBeUndefined();
  expect(api.mediaSrc("C:\\a b.png")).toBe("/media?path=C%3A%5Ca%20b.png");
});

it("waits for the new version after a restart and says when the old one is back", async () => {
  const reload = vi.fn();
  const { remote } = connected(reload);
  const failed = vi.fn();
  const restart = () => {
    fetching.mockRejectedValueOnce(new TypeError("Load failed"));
    void remoteApi(remote).restartToUpdate().catch(failed);
    return vi.advanceTimersByTimeAsync(0);
  };
  await restart();
  expect(failed).not.toHaveBeenCalled();
  latest().say("hello", "1.0.0");
  await vi.advanceTimersByTimeAsync(14_000);
  expect(failed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(String(failed.mock.calls[0])).toContain("still runs version 1.0.0");
  await restart();
  latest().say("hello", "1.1.0");
  await vi.advanceTimersByTimeAsync(0);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(failed).toHaveBeenCalledTimes(1);
  fetching.mockResolvedValueOnce(Response.json("Work is still running", { status: 422 }));
  await expect(remoteApi(remote).restartToUpdate()).rejects.toBe("Work is still running");
});

it.each([2_000, 14_000])("reports a failed update when the old version closes after %i ms and comes back", async (open) => {
  const { remote } = connected();
  const failed = vi.fn();
  fetching.mockRejectedValueOnce(new TypeError("Load failed"));
  void remoteApi(remote).restartToUpdate().catch(failed);
  await vi.advanceTimersByTimeAsync(0);
  latest().say("hello", "1.0.0");
  await vi.advanceTimersByTimeAsync(open);
  latest().onerror!();
  fetching.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await vi.advanceTimersByTimeAsync(6_000);
  expect(failed).not.toHaveBeenCalled();
  latest().say("hello", "1.0.0");
  await vi.advanceTimersByTimeAsync(16_000);
  expect(failed).toHaveBeenCalledTimes(1);
});

it("reconnects, reads again what it missed and keeps its listeners", async () => {
  const { remote, states } = connected();
  const changed = vi.fn();
  const back = vi.fn();
  const automations = vi.fn();
  remoteApi(remote).onAutomationsChanged!(automations);
  remoteApi(remote).onThreadChanged(changed);
  remote.onReconnect(back);
  latest().say("thread-changed", '"a"');
  expect(changed).toHaveBeenLastCalledWith("a");
  latest().onerror!();
  fetching.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await vi.advanceTimersByTimeAsync(2000);
  expect(Source.all).toHaveLength(2);
  expect(back).not.toHaveBeenCalled();
  latest().say("hello", "1.0.0");
  expect(back).toHaveBeenCalledTimes(1);
  expect(automations).toHaveBeenCalledTimes(1);
  latest().say("thread-changed", '"b"');
  expect(changed.mock.calls).toEqual([["a"], ["b"]]);
  expect(states).toEqual(["away", "connected", "away", "connected"]);
});

it("replaces a stream that iOS froze", async () => {
  connected();
  const frozen = latest();
  await vi.advanceTimersByTimeAsync(31_000);
  expect(frozen.closed).toBe(true);
  expect(Source.all.length).toBeGreaterThan(1);
});

it("loads the new version's page after an update", async () => {
  const reload = vi.fn();
  connected(reload);
  latest().onerror!();
  fetching.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await vi.advanceTimersByTimeAsync(2000);
  latest().say("hello", "1.1.0");
  expect(reload).toHaveBeenCalledTimes(1);
});

it("stops trying when the phone was removed", async () => {
  const { states } = connected();
  latest().onerror!();
  fetching.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(states.at(-1)).toBe("unpaired");
  expect(Source.all).toHaveLength(1);
});

it("leaves the computer's microphone alone", () => {
  const { remote } = connected();
  expect(remoteApi(remote).speech).toBeUndefined();
});
