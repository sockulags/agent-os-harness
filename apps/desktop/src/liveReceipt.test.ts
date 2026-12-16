import { expect, it, vi } from "vitest";
import { tauriApi } from "./api";
import type { ThreadLive } from "./contracts/ThreadLive";

const host = vi.hoisted(() => ({ listen: vi.fn(), invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: host.listen }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: host.invoke }));

it.each(["missed", "superseded", "left"])("reads the first live chunk after subscription when %s", async scenario => {
  const receive = vi.fn();
  const off = vi.fn();
  let active!: (message: { payload: ThreadLive }) => void;
  let connected!: () => void;
  const listening = new Promise<void>(resolve => { connected = resolve; });
  host.listen.mockImplementationOnce(async (_, callback) => {
    active = callback;
    await listening;
    return off;
  });
  const first = { text: "waiting", thought: false };
  const newer = { text: "waiting for input", thought: false };
  let reply!: () => void;
  const result = new Promise(resolve => { reply = () => resolve(first); });
  host.invoke.mockClear().mockReturnValueOnce(result);
  const stop = tauriApi.onThreadLive(receive, "one");
  expect(host.invoke).not.toHaveBeenCalled();
  connected();
  await vi.waitFor(() => expect(host.invoke).toHaveBeenCalledWith("thread_live", { id: "one" }));
  active({ payload: { id: "another", live: newer } });
  if (scenario === "superseded") active({ payload: { id: "one", live: newer } });
  if (scenario === "left") stop();
  reply();
  await result;
  await Promise.resolve();
  if (scenario === "left") expect(receive).not.toHaveBeenCalled();
  else {
    expect(receive.mock.calls).toEqual([[{ id: "one", live: scenario === "missed" ? first : newer }]]);
    stop();
  }
  expect(off).toHaveBeenCalledTimes(1);
});
