import { createRef } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SAMPLE_THREAD } from "./fixtures/sample-thread";
import { GitView } from "./pages/GitView";
import type { ProjectPull } from "./contracts/ProjectPull";

const pull: ProjectPull = {
  head: "a".repeat(40),
  title: "Handle a paused thread",
  base: "main",
  branch: "topic",
  body: "Preserve the draft",
  blocked: null,
  dependsOn: null,
  fork: false,
  number: 7,
  issues: [4],
  checks: ["Windows · SUCCESS"],
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

async function open(row: ProjectPull = pull) {
  const data = { repository: "team/project", branch: "topic", pulls: [row] };
  const gitProject = vi.fn(async () => data);
  const gitMerge = vi.fn(async () => {});
  const gitDiff = vi.fn(async () => "diff --git a/file b/file\n@@ -1 +1 @@\n-old\n+new");
  const gitIssue = vi.fn(async () => ({
    number: 4,
    title: "Typing",
    body: "A draft disappears",
    comments: ["Robin · Example"],
  }));
  const send = vi.fn(async () => true);
  const prepare = vi.fn();
  const gitSearchIssues = vi.fn(async () => [{ number: 4, title: "Keep typing" }]);
  const api = { gitSearchIssues, gitProject, gitMerge, gitDiff, gitIssue };
  const { meta } = SAMPLE_THREAD;
  const opener = createRef<() => void>();
  render(
    <GitView
      api={api}
      send={send}
      prepare={prepare}
      src={(p) => p}
      opener={opener}
      view={{
        ...SAMPLE_THREAD,
        items: [
          {
            type: "agent",
            text: "clip",
            at: "",
            diffs: [],
            media: [{ folder: null, total: 1, files: [{ path: "demo.mp4", kind: "video", bytes: 42 }] }],
          },
        ],
      }}
    />,
  );
  expect(gitProject).not.toHaveBeenCalled();
  act(() => opener.current?.());
  fireEvent.click(await screen.findByText(pull.title));
  return { gitSearchIssues, gitIssue, gitMerge, gitProject, send, prepare, data, meta };
}

it("only merges the displayed head and moves the result to history", async () => {
  const { gitMerge, gitProject, data, meta } = await open();
  expect(gitMerge).not.toHaveBeenCalled();
  gitProject.mockResolvedValue({ ...data, pulls: [] });
  fireEvent.click(screen.getByText("Merge…"));
  expect(screen.getByText(/^Merge #7 into main\?/)).toBeTruthy();
  expect(gitMerge).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Merge into main" }));
  expect(gitMerge).toHaveBeenCalledWith(meta.id, {
    number: 7,
    head: pull.head,
    base: "main",
    repository: "team/project",
  });
  expect(await screen.findByText("Merged here")).toBeTruthy();
  cleanup();
  const stored = JSON.parse(localStorage.getItem("harness.merged.team/project")!);
  expect(stored).toEqual([{ number: pull.number, title: pull.title }]);
  render(<GitView standalone={() => {}} api={{gitProject}} send={async () => false} prepare={() => {}} src={p => p} view={SAMPLE_THREAD} />);
  expect(await screen.findByText("#7 Handle a paused thread")).toBeTruthy();
  cleanup();
  const other = {repository:"other/project", branch:"topic", pulls:[], assignedIssues:[{number:42,title:"Login"}]};
  render(<GitView standalone={() => {}} api={{gitProject:async () => other}} send={async () => false} prepare={() => {}} src={p => p} view={SAMPLE_THREAD} />);
  expect(await screen.findByText("#42 Login")).toBeTruthy();
  expect(screen.queryByText("Merged here")).toBeNull();
});

it("keeps line and video feedback local until explicitly sent", async () => {
  const { send, gitMerge } = await open();
  fireEvent.click(screen.getByText("Diff"));
  fireEvent.click(await screen.findByText("+new"));
  const video = document.querySelector("video")!;
  video.currentTime = 14;
  vi.spyOn(video, "pause").mockImplementation(() => {});
  fireEvent.click(screen.getByText("Comment on demo.mp4"));
  const editor = screen.getByLabelText("Local review draft") as HTMLTextAreaElement;
  expect(editor.value).toContain("file:1");
  expect(editor.value).toContain("14.00s");
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Send to agent"));
  await waitFor(() => expect(editor.value).toBe(""));
  expect(send).toHaveBeenCalledTimes(1);
  expect(gitMerge).not.toHaveBeenCalled();
});

it("prepares issue context in the composer without posting a comment", async () => {
  const { prepare, send } = await open();
  fireEvent.click(screen.getByText("Issue #4"));
  fireEvent.click(await screen.findByText("Write a message about it"));
  expect(prepare).toHaveBeenCalledWith(expect.stringContaining("Robin · Example"));
  expect(send).not.toHaveBeenCalled();
});

it("keeps a changed revision blocked until reviewed again", async () => {
  const { gitProject, data } = await open();
  fireEvent.click(screen.getByText("Mark reviewed"));
  gitProject.mockResolvedValue({ ...data, pulls: [{ ...pull, head: "b".repeat(40) }] });
  fireEvent.click(screen.getByLabelText("Refresh pull requests"));
  await screen.findByText(/Earlier evidence is outdated/);
  expect((screen.getByText("Merge…") as HTMLButtonElement).disabled).toBe(true);
});

it("keeps a review draft bound to its original target across retargeting", async () => {
  const { gitProject, data } = await open();
  fireEvent.change(screen.getByLabelText("Local review draft"), { target: { value: "Please fix" } });
  gitProject.mockResolvedValue({ ...data, pulls: [{ ...pull, base: "release" }] });
  fireEvent.click(screen.getByLabelText("Refresh pull requests"));
  await screen.findByText(/Notes from/);
  expect(screen.queryByText("Send to agent")).toBeNull();
  expect((screen.getByText("Merge…") as HTMLButtonElement).disabled).toBe(true);
});

it("a refresh after viewing a PR requires a new review even without a saved approval", async () => {
  const { gitProject, data } = await open();
  gitProject.mockResolvedValue({ ...data, pulls: [{ ...pull, head: "c".repeat(40) }] });
  fireEvent.click(screen.getByLabelText("Refresh pull requests"));
  await screen.findByText(/Earlier evidence is outdated/);
  expect((screen.getByText("Merge…") as HTMLButtonElement).disabled).toBe(true);
});

it("warns about outdated local evidence without overruling GitHub", async () => {
  await open({
    ...pull,
    verification: { current: false, revision: "b".repeat(40), files: [], claims: ["Draft saved"] },
  });
  expect(screen.getByText("The evidence here is from an earlier version.")).toBeTruthy();
  expect((screen.getByText("Merge…") as HTMLButtonElement).disabled).toBe(false);
});

it("searches on submit and opens the selected issue", async () => {
  const { gitSearchIssues, gitIssue, meta } = await open();
  const field = screen.getByLabelText("Find issue");
  fireEvent.change(field, { target: { value: "typing" } });
  expect(gitSearchIssues).not.toHaveBeenCalled();
  fireEvent.submit(field.closest("form")!);
  fireEvent.click(await screen.findByText("#4 Keep typing"));
  expect(gitSearchIssues).toHaveBeenCalledWith(meta.id, "typing");
  expect(gitIssue).toHaveBeenCalledWith(meta.id, 4);
  expect(await screen.findByText("A draft disappears")).toBeTruthy();
});

it("ignores an older search when a number opens directly", async () => {
  const { gitSearchIssues, gitIssue, meta } = await open();
  let resolve!: (hits: { number: number; title: string }[]) => void;
  gitSearchIssues.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  const field = screen.getByLabelText("Find issue");
  for (const value of ["typing", "#4"]) {
    fireEvent.change(field, { target: { value } });
    fireEvent.submit(field.closest("form")!);
  }
  resolve([{ number: 8, title: "Old" }]);
  expect(await screen.findByText("A draft disappears")).toBeTruthy();
  expect(gitIssue).toHaveBeenCalledWith(meta.id, 4);
  expect(gitSearchIssues).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("#8 Old")).toBeNull();
});
