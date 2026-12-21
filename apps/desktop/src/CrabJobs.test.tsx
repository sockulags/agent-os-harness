import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CrabJobs } from "./pages/CrabJobs";
import type { CrabJob } from "./contracts/CrabJob";

afterEach(cleanup);

it("shows live Compose clients separately from repeat joins and warns before stopping", async () => {
  const job: CrabJob = {
    id: "b".repeat(32), label: "Auto Compose hash", postgres: false, state: "running", usage: null, pid: 12,
    sharing: { services: ["api", "docs"], clients: 2, reuses: 5 },
  };
  const cancel = vi.fn(async (_id: string) => {});
  render(<CrabJobs load={async () => ({ version: 1, limit: 1, jobs: [job] })} cancel={cancel} />);
  expect(await screen.findByText("api, docs · 2 connected · 5 reuses")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Stop Automatic Compose bbbbbbbb" }));
  expect(screen.getByText(/disconnects all its clients/)).toBeTruthy();
  expect(cancel).not.toHaveBeenCalled();
});

it("distinguishes identical providers and targets a single job in the selected thread", async () => {
  const a = "t20261220214500-abcd1234", b = "t20261220214500-abcd1234-1";
  const job = (id: string, label: string): CrabJob => ({
    id: id.repeat(32), label, postgres: false, state: "running", usage: null, pid: 3,
  });
  const jobs = [job("1", "harness-agent/local@" + a), job("2", "harness-agent/local@" + b),
    job("3", "harness-check/test@" + b), job("4", "harness-agent/legacy")];
  const cancel = vi.fn(async (_id: string) => {});
  render(<CrabJobs load={async () => ({ version: 1, limit: 6, jobs })} cancel={cancel} />);
  const filter = await screen.findByRole("combobox", { name: "Thread" });
  expect(screen.getAllByText("harness-agent/local")).toHaveLength(2);
  expect(screen.getByText("harness-agent/legacy")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Stop harness-agent/local 11111111 in " + a }));
  fireEvent.change(filter, { target: { value: b } });
  expect(screen.queryByText("Confirm stop")).toBeNull();
  expect(screen.queryByText("Thread " + a)).toBeNull();
  expect(screen.getAllByText("Thread " + b)).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Stop harness-check/test 33333333 in " + b }));
  fireEvent.click(screen.getByText("Confirm stop"));
  await waitFor(() => expect(cancel).toHaveBeenCalledExactlyOnceWith("3".repeat(32)));
});

it("keeps parked projects cancellable and counts a pending wake once", async () => {
  const job: CrabJob = {
    id: "a".repeat(32), label: "Compose demo", postgres: false, state: "running", parked: true, usage: null, pid: 17,
  };
  const cancel = vi.fn(async (_id: string) => {});
  const load = vi.fn(async () => ({ version: 1, limit: 1, jobs: [job] }));
  render(<CrabJobs load={load} cancel={cancel} />);
  expect(await screen.findByText("Parked")).toBeTruthy();
  expect(screen.getByText(/0 running · 0 queued · 1 parked · 1 slot/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Stop Compose demo aaaaaaaa" }));
  job.parked = false;
  job.state = "waiting";
  fireEvent.click(screen.getByText("Confirm stop"));
  await waitFor(() => expect(cancel).toHaveBeenCalledExactlyOnceWith(job.id));
  expect(await screen.findByText(/0 running · 1 queued · 1 slot/)).toBeTruthy();
  expect(screen.queryByText("Parked")).toBeNull();
  expect(load).toHaveBeenCalledTimes(2);
});
