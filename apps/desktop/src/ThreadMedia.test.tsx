import { api } from "./fixtures/threadApi";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { thread } from "./fixtures/openThread";
import { SAMPLE_MEDIA_THREAD, SAMPLE_SHOTS } from "./fixtures/sample-media";
import { SAMPLE_META, SAMPLE_THREAD } from "./fixtures/sample-thread";

describe("spec 76e: pictures back to the agent", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  });

  it("draws on a copy, keeps the draft and adds a single PNG and note without sending early", async () => {
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) { this.open = true; },
      close(this: HTMLDialogElement) { this.open = false; },
    });
    vi.stubGlobal("URL", class extends URL { static createObjectURL() { return "blob:marked"; } });
    vi.stubGlobal("Image", class { src = ""; async decode() {} });
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback, type) => callback(new Blob(["png"], { type })));
    const calls = api(SAMPLE_MEDIA_THREAD);
    render(<App api={calls} initial={thread} />);
    const box = await screen.findByLabelText("Message");
    fireEvent.change(box, { target: { value: "First thought" } });
    fireEvent.click(screen.getByRole("img", { name: "skisser-b-kontakt-dator.png" }));
    fireEvent.click(screen.getByRole("button", { name: "Annotate" }));
    const editor = within(screen.getByRole("dialog", { name: "Annotate picture" }));
    const image = editor.getByRole("img");
    Object.defineProperties(image, { naturalWidth: { value: 800 }, naturalHeight: { value: 600 } });
    fireEvent.load(image);
    const layer = editor.getByLabelText("Drawing layer");
    Object.assign(layer, { setPointerCapture: vi.fn(), getBoundingClientRect: () => new DOMRect(5, 10, 400, 300) });
    const drag = () => {
      fireEvent.pointerDown(layer, { button: 0, isPrimary: true, clientX: 45, clientY: 40 });
      fireEvent.pointerMove(layer, { isPrimary: true, clientX: 165, clientY: 170 });
      fireEvent.pointerUp(layer, { isPrimary: true, clientX: 165, clientY: 170 });
    };
    drag();
    expect(layer.querySelector("rect")?.getAttribute("width")).toBe("240");
    fireEvent.click(editor.getByText("Arrow"));
    drag();
    fireEvent.click(editor.getByText("Undo"));
    expect(layer.querySelector("path")).toBeNull();
    drag();
    fireEvent.click(editor.getByText("Text"));
    fireEvent.change(editor.getByLabelText("Label"), { target: { value: "Here <&>" } });
    drag();
    fireEvent.change(editor.getByLabelText("Note"), { target: { value: "Move this" } });
    fireEvent.click(editor.getByText("Send to composer"));
    const name = "skisser-b-kontakt-dator-marked.png";
    await screen.findByRole("img", { name });
    expect(drawImage).toHaveBeenCalledTimes(2);
    expect(drawImage.mock.calls[0]![0]).toBe(image);
    const drawing = decodeURIComponent(drawImage.mock.calls[1]![0].src);
    expect(drawing).toContain("<rect");
    expect(drawing).toContain("<path");
    expect(drawing).toContain("Here &lt;&amp;&gt;");
    expect(calls.saveAttachment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name, type: "image/png" }));
    expect(calls.sendMessage).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "First thought\n\nMove this", [{ path: "C:\\media\\" + name, kind: "image", bytes: 3 }]);
  });
});

describe("spec 68: media in the thread", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("shows a folder as thumbnails and +N, and opens the viewer that pages, reveals and closes", async () => {
    const calls = api(SAMPLE_MEDIA_THREAD);
    render(<App api={calls} initial={thread} />);
    const group = (await screen.findAllByText("· 32 images"))[0]!.closest("[data-kind=media]") as HTMLElement;
    const thumbs = within(group).getAllByRole("button").filter((button) => button.getAttribute("title")?.endsWith(".png"));
    expect(thumbs).toHaveLength(4);
    expect(within(group).getByRole("button", { name: "+28" })).toBeTruthy();

    fireEvent.click(thumbs[0]!);
    const viewer = screen.getByRole("dialog", { name: "Image viewer" });
    expect(within(viewer).getByText("1 / 32")).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(within(viewer).getByText("2 / 32")).toBeTruthy();
    expect(within(viewer).getByTitle(SAMPLE_SHOTS[1]!.path)).toBeTruthy();
    fireEvent.click(within(viewer).getByRole("button", { name: /Show in folder/ }));
    expect(calls.revealMedia).toHaveBeenCalledWith(SAMPLE_SHOTS[1]!.path);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Image viewer" })).toBeNull();
  });

  it("shows one image on its own, files as rows that open, and the turn's diffs folded", async () => {
    const calls = api(SAMPLE_MEDIA_THREAD);
    render(<App api={calls} initial={thread} />);
    const single = await screen.findByRole("img", { name: "skisser-b-kontakt-dator.png" });
    expect(single.getAttribute("src")).toBe(`media://${SAMPLE_SHOTS[4]!.path}`);
    expect(single.closest("[data-kind=media]")?.textContent).not.toContain("+");

    fireEvent.click(screen.getByRole("button", { name: /resume\.md/ }));
    const preview = screen.getByRole("dialog", { name: "resume.md" });
    expect(calls.openMedia).not.toHaveBeenCalled();
    fireEvent.click(within(preview).getByRole("button", { name: "Close" }));

    const summary = screen.getByRole("button", { name: "Review changes, 2 files, 16 added, 5 removed" });
    expect(summary.textContent).toBe("+16−5");
    expect(screen.queryByText("src/steps/AddressStep.tsx")).toBeNull();
    fireEvent.click(summary);
    const diff = await screen.findByRole("dialog", { name: "Changes in this reply" });
    expect(within(diff).getByRole("button", { name: /AddressStep/ }).title).toBe("src/steps/AddressStep.tsx");
    expect(diff.textContent).not.toContain("+new");
    fireEvent.click(within(diff).getByRole("button", { name: /ContactStep/ }));
    expect(diff.textContent).toContain("+new");
    expect(diff.textContent).toContain("+2");
    expect(diff.textContent).toContain("−2");
    expect(diff.querySelector("[data-kind=code]")?.textContent).toContain('+    <Stepper steps={steps} current="address" />');
  });

  it("shows the user's attachment above their bubble", async () => {
    render(<App api={api(SAMPLE_MEDIA_THREAD)} initial={thread} />);
    const bubble = await screen.findByText("Kan rubriken ligga så här i stället, ovanför stegen?");
    expect(within(bubble.parentElement!).getByRole("img", { name: "skisser-c-kontakt-mobil.png" })).toBeTruthy();
  });

  it("attaches a pasted or picked file and sends it with the message, or alone", async () => {
    vi.stubGlobal("URL", class extends URL { static createObjectURL() { return "blob:preview"; } static revokeObjectURL() {} });
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false });
    render(<App api={calls} initial={thread} />);
    const box = await screen.findByLabelText("Message");
    const shot = new File(["png"], "shot.png", { type: "image/png" });
    fireEvent.paste(box, { clipboardData: { files: [shot] } });
    const attached = await screen.findByRole("img", { name: "shot.png" });
    expect(attached.getAttribute("src")).toBe("blob:preview");
    expect(calls.saveAttachment).toHaveBeenCalledWith(shot);

    fireEvent.change(box, { target: { value: "Like this" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const saved = { path: "C:\\media\\shot.png", kind: "image", bytes: 3 };
    expect(calls.sendMessage).toHaveBeenCalledWith(SAMPLE_META.id, "Like this", [saved]);
    expect(screen.queryByRole("img", { name: "shot.png" })).toBeNull();

    const notes = new File(["notes"], "notes.png", { type: "image/png" });
    fireEvent.change(screen.getByTestId("attach-input"), { target: { files: [notes] } });
    await screen.findByRole("img", { name: "notes.png" });
    fireEvent.click(screen.getByRole("button", { name: "Remove notes.png" }));
    expect(screen.queryByRole("img", { name: "notes.png" })).toBeNull();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByTestId("attach-input"), { target: { files: [notes] } });
    await screen.findByRole("img", { name: "notes.png" });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(calls.sendMessage).toHaveBeenLastCalledWith(SAMPLE_META.id, "", [{ path: "C:\\media\\notes.png", kind: "image", bytes: 5 }]);
  });

  it("says why a file could not be attached", async () => {
    const calls = api({ ...SAMPLE_THREAD, turnRunning: false }, { saveAttachment: vi.fn(async () => Promise.reject(new Error("big.png is 30 MB; files up to 20 MB can be attached (media.attachmentMaxMb)"))) });
    render(<App api={calls} initial={thread} />);
    fireEvent.change(await screen.findByTestId("attach-input"), { target: { files: [new File(["x"], "big.png")] } });
    expect(await screen.findByText(/files up to 20 MB/)).toBeTruthy();
  });
});
