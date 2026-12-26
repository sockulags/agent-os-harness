import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";
import { ProjectPulls } from "./pages/projects/ProjectPulls";

afterEach(() => { cleanup(); localStorage.clear(); });

const pull = (number: number, title: string, blocked: string | null) => ({ number, title, blocked, url: `https://github.com/studio/shop/pull/${number}` });
const repository = { name: "shop", path: "/code/shop", repository: "studio/shop", problem: null };

it("lists the open pull requests and says what holds each of them", async () => {
  const projectPulls = vi.fn(async () => [{ ...repository, pulls: [pull(4, "Keep the postcode", null), pull(5, "Round the totals", "Merge conflicts")] }]);
  render(<ProjectPulls api={api(SAMPLE_THREAD, { projectPulls })} project="p1" rows={[]} onOpen={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /^Pull requests.*2 open.*1 failed/ }));
  const [second, first] = await screen.findAllByRole("listitem");
  expect(first!.textContent).toBe("Keep the postcodeReady to merge");
  expect(second!.textContent).toBe("Round the totalsMerge conflicts");
  // No thread works in the folder, so its checks are read on GitHub.
  expect(within(first!).getByRole("link").getAttribute("href")).toBe("https://github.com/studio/shop/pull/4");
});

it("opens one through a thread in the same folder", async () => {
  const projectPulls = async () => [{ ...repository, pulls: [pull(4, "Keep the postcode", null)] }];
  const gitReviewView = vi.fn(async () => SAMPLE_THREAD);
  const row = { meta: { ...SAMPLE_META, project: "/code/shop" }, status: "idle" as const, questions: 0, lastActivity: SAMPLE_META.createdAt, older: false };
  render(<ProjectPulls api={api(SAMPLE_THREAD, { projectPulls, gitReviewView })} project="p2" rows={[row]} onOpen={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /^Pull requests1 open/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Keep the postcode/ }));
  expect(gitReviewView).toHaveBeenCalledWith(SAMPLE_META.id, expect.any(String));
});

it("says when GitHub did not answer, and that none are open", async () => {
  const quiet = render(<ProjectPulls api={api(SAMPLE_THREAD, { projectPulls: async () => [{ ...repository, pulls: [] }] })} project="p3" rows={[]} onOpen={vi.fn()} />);
  expect((await screen.findByRole("button", { name: "Pull requestsNone open" })).hasAttribute("disabled")).toBe(true);
  quiet.unmount();
  render(<ProjectPulls api={api(SAMPLE_THREAD, { projectPulls: async () => [{ ...repository, pulls: [], problem: "Sign in with gh auth login" }] })} project="p4" rows={[]} onOpen={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Pull requestsNo answer" }));
  expect((await screen.findByText("GitHub did not answer for shop.")).title).toBe("Sign in with gh auth login");
});
