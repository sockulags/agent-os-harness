import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CrabJobs } from "./pages/CrabJobs";
import type { CrabJob } from "./contracts/CrabJob";

afterEach(cleanup);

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
