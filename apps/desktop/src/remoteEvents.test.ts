// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The bytes the server's own test expects on the wire, without the last event's empty line.
import wire from "./fixtures/remote-events.txt?raw";
import { remoteHost } from "./remote/host";

const [hello, ping, resync] = (wire + "\n").match(/[^]*?\n\n/g) as [string, string, string];
const bare = (event: string) => event.replace(/^data:.*\n/m, "");

/** Reads a stream as the HTML standard says: an event without a data line is dropped. */
class Stream extends EventTarget {
  static all: Stream[] = [];
  onerror: (() => void) | null = null;
  closed = false;
  private rest = "";
  private type = "";
  private data = "";
  constructor(public url: string) { super(); Stream.all.push(this); }
  close() { this.closed = true; }
  receive(text: string) {
    if (this.closed) return;
    const lines = (this.rest + text).split(/\r\n|\n|\r/);
    this.rest = lines.pop()!;
    for (const line of lines) this.line(line);
  }
  private line(line: string) {
    if (!line) {
      if (this.data) this.dispatchEvent(new MessageEvent(this.type || "message", { data: this.data.slice(0, -1) }));
      this.type = this.data = "";
      return;
    }
    const [, field, value] = /^([^:]*):? ?(.*)$/.exec(line)!;
    if (field === "event") this.type = value!;
    if (field === "data") this.data += value! + "\n";
  }
}
const latest = () => Stream.all.at(-1)!;
let stop = () => {};

function connected() {
  const remote = remoteHost({ reload: () => {} });
  const read = vi.fn();
  remote.onReconnect(read);
  stop = remote.start();
  latest().receive(hello);
  expect(read).toHaveBeenCalledTimes(1);
  return read;
}
async function pings(count: number, event: string) {
  for (let i = 0; i < count; i++) {
    await vi.advanceTimersByTimeAsync(15_000);
    latest().receive(event);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  Stream.all = [];
  vi.stubGlobal("EventSource", Stream);
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("follows the standard: no data line, no event", () => {
  const stream = new Stream("/");
  const heard: string[] = [];
  for (const name of ["a", "b", "message"]) stream.addEventListener(name, event => heard.push(`${name}=${(event as MessageEvent<string>).data}`));
  stream.receive("event: a\n\nevent: b\ndata\n\ndata: 1\nda");
  stream.receive("ta:2\n\n: note\n\n");
  expect(heard).toEqual(["b=", "message=1\n2"]);
});

it("keeps one stream and reads nothing again while the computer is quiet", async () => {
  const read = connected();
  await pings(40, ping);
  expect(Stream.all).toHaveLength(1);
  expect(read).toHaveBeenCalledTimes(1);
});

it("reads everything again on the same stream when it missed events", () => {
  const read = connected();
  latest().receive(resync);
  expect(read).toHaveBeenCalledTimes(2);
  expect(Stream.all).toHaveLength(1);
});

it("still replaces a stream that goes silent after pings", async () => {
  const read = connected();
  await pings(4, ping);
  const silent = latest();
  await vi.advanceTimersByTimeAsync(31_000);
  expect(silent.closed).toBe(true);
  latest().receive(hello);
  expect(read).toHaveBeenCalledTimes(2);
});

it("still recovers by itself with a computer that sends pings without data", async () => {
  const read = connected();
  await vi.advanceTimersByTimeAsync(15_000);
  latest().receive(bare(ping));
  await vi.advanceTimersByTimeAsync(15_000);
  latest().receive(hello);
  expect(Stream.all).toHaveLength(2);
  expect(read).toHaveBeenCalledTimes(2);
});
