import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ProjectGit } from "./pages/ProjectGit";
import { api } from "./fixtures/threadApi";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { read, write } from "./pages/localDraft";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("reviews a project without switching threads and prepares an issue only on request", async () => {
  const onPrepare = vi.fn();
  const gitProject = vi.fn(async () => ({ repository: "team/forms", branch: "main", pulls: [] }));
  const backend = api(SAMPLE_THREAD, {
    gitProject,
    gitIssue: async () => ({ number: 7, title: "Keep draft", body: "Lost after reload", comments: [] }),
  });
  const key = "harness.thread." + SAMPLE_META.id + ".draft";
  write(key, "Already here");
  write("harness.thread.other.draft", "Leave this alone");
  const rows = await backend.listThreads();
  render(<ProjectGit api={backend} rows={rows} restore={false} onPrepare={onPrepare} />);
  expect(gitProject).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Pull requests and issues" }));
  fireEvent.click(await screen.findByText(SAMPLE_META.title));
  await screen.findByText("No open pull requests.");
  expect(gitProject).toHaveBeenCalledWith(SAMPLE_META.id);
  const input = screen.getByLabelText("Find issue");
  fireEvent.change(input, { target: { value: "7" } });
  fireEvent.submit(input.closest("form")!);
  const prepare = await screen.findByText("Prepare task");
  expect(onPrepare).not.toHaveBeenCalled();
  fireEvent.click(prepare);
  await waitFor(() => expect(onPrepare).toHaveBeenCalledWith(SAMPLE_META.id));
  expect(backend.sendMessage).not.toHaveBeenCalled();
  expect(read(key)).toContain("Lost after reload");
  expect(read(key)).toContain("Already here");
  expect(read("harness.thread.other.draft")).toBe("Leave this alone");
});
