import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { App } from "./App";
import "./fixtures/openThread";
import { api } from "./fixtures/threadApi";
import { SAMPLE_MATRIX } from "./sample-matrix";

it("tests the selected provider only on request and starts an example only after review", async () => {
  const runProbe = vi.fn(async () => SAMPLE_MATRIX);
  const client = api(undefined, { listThreads: async () => [], runProbe });
  render(<App api={client} />);
  const test = await screen.findByRole("button", { name: "Test connection" });
  expect(runProbe).not.toHaveBeenCalled();
  fireEvent.click(test);
  expect(runProbe).toHaveBeenCalledWith("claude");
  await screen.findByText(/Claude passed the connection checks/);
  const idea = await screen.findByRole("button", { name: /^Explain how/ });
  const task = idea.textContent;
  fireEvent.click(idea);
  expect(screen.getByLabelText("Message")).toHaveProperty("value", task);
  expect(client.startThread).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Start thread" }));
  await waitFor(() => expect(client.startThread).toHaveBeenCalledWith("claude", null, task, expect.objectContaining({ trust: "standard" })));
});

it("keeps the first task intact after a failed test and offers a retry", async () => {
  const runProbe = vi.fn(async () => SAMPLE_MATRIX).mockRejectedValueOnce(new Error("Connection failed"));
  render(<App api={api(undefined, { listThreads: async () => [], runProbe })} />);
  fireEvent.change(await screen.findByLabelText("Message"), { target: { value: "Explain the project" } });
  fireEvent.click(await screen.findByRole("button", { name: "Test connection" }));
  await screen.findByText(/Connection failed/);
  fireEvent.click(screen.getByRole("button", { name: "Test again" }));
  await screen.findByText(/Claude passed the connection checks/);
  expect(screen.getByLabelText("Message")).toHaveProperty("value", "Explain the project");
});
