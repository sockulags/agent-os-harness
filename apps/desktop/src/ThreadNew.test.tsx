import { api } from "./fixtures/threadApi";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import "./fixtures/openThread";
import { sampleListFolders } from "./fixtures/sample-folders";
import { SAMPLE_CHOICES, SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

describe("new thread", () => {
  afterEach(() => {
    localStorage.removeItem("harness.projectFolders");
    vi.unstubAllGlobals();
  });

  it("filters paths, selects by keyboard and preserves the draft on Escape", async () => {
    localStorage.setItem("harness.projectFolders", JSON.stringify(["C:\\code\\agent-os", "C:\\code\\my-store"]));
    render(<App api={api()} />);
    const message = await screen.findByLabelText("Message");
    fireEvent.change(message, { target: { value: "Keep me" } });
    fireEvent.click(await screen.findByRole("button", { name: "Choose a folder" }));
    const search = await screen.findByRole("combobox", { name: "Search folders" });
    fireEvent.change(search, { target: { value: "CODE/" } });
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });
    const trigger = await screen.findByRole("button", { name: "Folder: my-store" });
    fireEvent.click(trigger);
    const again = await screen.findByRole("combobox", { name: "Search folders" });
    fireEvent.change(again, { target: { value: "agent" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(again, { key: "Escape" });
    await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
    expect(screen.getByDisplayValue("Keep me")).toBe(message);
  });

  it("keeps the selected project when the system folder dialog is cancelled", async () => {
    const chooseProject = vi.fn().mockResolvedValueOnce((await sampleListFolders("C:\\code")).folder).mockResolvedValueOnce(null);
    render(<App api={api(SAMPLE_THREAD, { chooseProject })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Choose a folder" }));
    fireEvent.click(await screen.findByRole("button", { name: "Browse…" }));
    const trigger = await screen.findByRole("button", { name: "Folder: code" });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: "Browse…" }));
    expect(chooseProject).toHaveBeenCalledTimes(2);
    expect(trigger.title).toBe("C:\\code");
  });

  it("reuses a chosen non-repository after remount without any thread history", async () => {
    const calls = api(SAMPLE_THREAD, { listThreads: async () => [] });
    const first = render(<App api={calls} />);
    fireEvent.click(await screen.findByRole("button", { name: "Choose a folder" }));
    fireEvent.click(await screen.findByRole("button", { name: "Browse…" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use you" }));
    first.unmount();

    for (const prompt of ["First", "Second"]) {
      const page = render(<App api={calls} />);
      fireEvent.click(await screen.findByRole("button", { name: "Choose a folder" }));
      fireEvent.click(await screen.findByRole("option", { name: /you/ }));
      await screen.findByRole("button", { name: "Folder: you" });
      fireEvent.change(screen.getByLabelText("Message"), { target: { value: prompt } });
      const start = screen.getByRole("button", { name: "Start thread" });
      await waitFor(() => expect(start.hasAttribute("disabled")).toBe(false));
      fireEvent.click(start);
      expect(calls.startThread).toHaveBeenLastCalledWith("claude", "C:\\Users\\you", prompt, expect.anything());
      page.unmount();
    }
  });

  it("previews pasted images and sends only the remaining image on the first turn", async () => {
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL(file: File) { return "blob:" + file.name; }
      static revokeObjectURL() {}
    });
    const calls = api();
    render(<App api={calls} />);
    const box = await screen.findByLabelText("Message");
    const files = ["one.png", "two.png"].map((name) => new File(["png"], name, { type: "image/png" }));
    fireEvent.paste(box, { clipboardData: { files } });
    expect((await screen.findByAltText("two.png")).getAttribute("src")).toBe("blob:two.png");
    fireEvent.click(screen.getByRole("button", { name: "Remove one.png" }));
    fireEvent.change(box, { target: { value: "Compare" } });
    fireEvent.click(screen.getByRole("button", { name: "Start thread" }));
    expect(calls.startThread).toHaveBeenCalledWith("claude", null, "Compare", expect.anything(), [
      { path: "C:\\media\\two.png", kind: "image", bytes: 3 },
    ]);
  });

  it("offers only fit providers and says why the others cannot be main agent", async () => {
    const calls = api();
    render(<App api={calls} />);

    fireEvent.click(await screen.findByRole("button", { name: "Choose a folder" }));
    const recent = await screen.findByRole("option", { name: /my-store/ });
    recent.focus();
    fireEvent.click(recent);
    const selected = await screen.findByRole("button", { name: "Folder: my-store" });
    expect(within(selected).getByText("git · main")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText("Message"));
    expect(selected.getAttribute("aria-expanded")).toBe("false");

    // Spec 63: one menu picks provider and model; a provider that is not installed is left out.
    const picker = screen.getByRole("button", { name: /^Model:/ });
    expect(picker.textContent).toContain("Claude · Opus 5.5");
    fireEvent.click(picker);
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "gpt-5.5" }));
    expect(screen.queryByRole("group", { name: "Gemini" })).toBeNull();
    expect(picker.textContent).toContain("Codex · gpt-5.5");

    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Why is the form slow?" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Start thread" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Start thread" }));
    expect(calls.startThread).toHaveBeenCalledWith("codex", "C:\\code\\my-store", "Why is the form slow?", {
      model: "gpt-5.5",
      // The effort on screen goes along to the new provider, which has it too.
      thoughtLevel: "medium",
      trust: "standard",
    });
  });

  it("keeps an explicit main agent selection visible but refuses it outside the project's allowlist", async () => {
    const calls = api(SAMPLE_THREAD, {
      mainAgents: async (folder) => folder
        ? SAMPLE_CHOICES.map((choice) => choice.provider === "codex" ? { ...choice, available: false, reason: "Project policy excludes codex" } : choice)
        : SAMPLE_CHOICES,
    });
    render(<App api={calls} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Model:/ }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "gpt-5.5" }));
    fireEvent.click(await screen.findByRole("button", { name: "Choose a folder" }));
    fireEvent.click(await screen.findByRole("option", { name: /my-store/ }));
    await screen.findByRole("button", { name: "Folder: my-store" });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Inspect this" } });
    expect(await screen.findByText(/Codex cannot lead a thread yet: Project policy excludes codex/)).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Enter" });
    expect(calls.startThread).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^Model:/ }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Opus 5.5" }));
    expect(screen.getByRole("button", { name: "Start thread" }).hasAttribute("disabled")).toBe(false);
  });

  it("starts with the model and trust level picked, and Enter starts it", async () => {
    const calls = api(SAMPLE_THREAD, { defaultTrust: async () => "full" });
    render(<App api={calls} />);

    expect((await screen.findByRole("button", { name: /^Permissions:/ })).textContent).toContain("Full");
    fireEvent.click(screen.getByRole("button", { name: /^Model:/ }));
    expect((await screen.findByRole("menuitemradio", { name: "Opus 5.5" })).getAttribute("aria-checked")).toBe("true");
    // Only the models kept on the Providers page are offered.
    expect(screen.queryByRole("menuitemradio", { name: "Haiku 5.5" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Sonnet 5.5" }));
    fireEvent.click(screen.getByRole("button", { name: /^Permissions:/ }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /Ask me/ }));
    const box = screen.getByLabelText("Message");
    fireEvent.change(box, { target: { value: "Fix the postcode" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(calls.startThread).toHaveBeenCalledWith("claude", null, "Fix the postcode", {
      model: "sonnet",
      thoughtLevel: null,
      trust: "ask",
    });
  });

  it("browses to a repository without typing a path", async () => {
    const calls = api(SAMPLE_THREAD, { listThreads: async () => [] });
    render(<App api={calls} />);

    expect(await screen.findByText("Choose a folder")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Choose a folder" }));
    fireEvent.click(await screen.findByRole("button", { name: "Browse…" }));
    const browser = await screen.findByRole("region", { name: "Browse folders" });
    expect(document.activeElement).toBe(within(browser).getByLabelText("Folder path"));
    fireEvent.click(await within(browser).findByRole("button", { name: "C:\\" }));
    fireEvent.click(await within(browser).findByRole("button", { name: "code" }));
    fireEvent.change(within(browser).getByLabelText("Filter folders"), { target: { value: "sto" } });
    expect(within(browser).queryByText("agent-os")).toBeNull();
    fireEvent.click(await within(browser).findByRole("button", { name: "Use my-store" }));

    expect(screen.queryByRole("region", { name: "Browse folders" })).toBeNull();
    expect(screen.getByTitle("C:\\code\\my-store")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Why is the form slow?" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Start thread" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Start thread" }));
    expect(calls.startThread).toHaveBeenCalledWith("claude", "C:\\code\\my-store", "Why is the form slow?", {
      model: null,
      thoughtLevel: null,
      trust: "standard",
    });
  });

  it("lists earlier threads in the sidebar", async () => {
    render(<App api={api()} />);
    const nav = screen.getByRole("navigation", { name: "Threads" });
    expect(await within(nav).findByText(SAMPLE_META.title)).toBeTruthy();
  });
});
