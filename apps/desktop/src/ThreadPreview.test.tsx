import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { api } from "./fixtures/threadApi";
import { pickInThreadMenu } from "./fixtures/threadMenu";
import { SAMPLE_THREAD } from "./fixtures/sample-thread";
import { RenderContext } from "./components/render-frame";
import { ThreadPreview } from "./pages/ThreadPreview";

afterEach(cleanup);

function setup(title = "Cart") {
  const send = vi.fn(async (_text: string) => true);
  render(<RenderContext.Provider value={{ thread: "a", maxHeight: 600, src: id => "http://render.localhost/" + id }}>
    <ThreadPreview thread="a" items={[{ type: "render", title, id: "prototype1", at: "", height: 320 }]} send={send} />
  </RenderContext.Provider>);
  return send;
}

function open(url: string) {
  fireEvent.change(screen.getByLabelText("Development server"), { target: { value: url } });
  fireEvent.click(screen.getByText("Open"));
}

function pin(text: string, start = { clientX: 90, clientY: 70 }, end = { clientX: 30, clientY: 20 }) {
  const layer = screen.getByLabelText("Select region");
  fireEvent.pointerDown(layer, { pointerId: 1, ...start, button: 0 });
  fireEvent.pointerUp(layer, { pointerId: 1, ...end });
  const comments = screen.getAllByRole("textbox", { name: /Comment/ });
  fireEvent.change(screen.getByLabelText("Comment " + comments.length), { target: { value: text } });
}

it("blocks frame input only while inspecting and sends multiple visual regions together", async () => {
  const send = setup();
  open("http://localhost:3000/");
  const frame = screen.getByTitle("Preview target");
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  expect(frame.hasAttribute("inert")).toBe(false);
  expect(screen.queryByLabelText("Select region")).toBeNull();
  fireEvent.click(screen.getByText("Inspect"));
  expect(frame.hasAttribute("inert")).toBe(true);
  expect(frame.style.pointerEvents).toBe("none");
  pin("Move button");
  pin("Beside search");
  fireEvent.click(screen.getByText("Send feedback"));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  const message = send.mock.calls[0]?.[0];
  for (const part of ["localhost:3000", "390×844", "30,20", "60×50", "Move button", "Beside search"]) {
    expect(message).toContain(part);
  }
  fireEvent.click(screen.getByText("Interact"));
  expect(frame.hasAttribute("inert")).toBe(false);
  expect(frame.style.pointerEvents).toBe("");
});

it("identifies a prototype without passing its title off as user feedback", async () => {
  const send = setup("Cart\n1. At 1,1 · 1×1 · Extra note");
  fireEvent.click(screen.getByRole("button", { name: /Cart/ }));
  fireEvent.click(screen.getByText("Inspect"));
  pin("Real note");
  fireEvent.click(screen.getByText("Send feedback"));
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  const message = send.mock.calls[0]?.[0];
  expect(message).toContain("prototype1");
  expect(message).toContain("Real note");
  expect(message).not.toContain("Extra note");
});

it.each([
  { target: "web", launch: "Launch URL: http://localhost:3000/start" },
  { target: "prototype", launch: "Launch prototype: prototype1" },
])("identifies the $target launch after navigation before a new comment", async ({ target, launch }) => {
  const send = setup();
  if (target === "web") open("http://localhost:3000/start");
  else fireEvent.click(screen.getByRole("button", { name: "Cart" }));
  const frame = screen.getByTitle("Preview target");
  fireEvent.load(frame);
  fireEvent.load(frame);
  fireEvent.click(screen.getByText("Inspect"));
  pin("Cart note");
  fireEvent.click(screen.getByText("Send feedback"));
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  const message = send.mock.calls[0]?.[0];
  expect(message).toContain(launch);
  expect(message).toContain("Current location unverified");
});

it("keeps corner clicks inside the viewport and allows full viewport drags", async () => {
  const send = setup();
  open("http://localhost:3000/");
  fireEvent.click(screen.getByText("Inspect"));
  const corner = { clientX: 389.75, clientY: 843.75 };
  pin("Corner", corner, corner);
  pin("Full", { clientX: 0, clientY: 0 }, { clientX: 390, clientY: 844 });
  fireEvent.click(screen.getByText("Send feedback"));
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  const message = send.mock.calls[0]?.[0];
  expect(message).toContain("At 389,843 · 1×1 · Corner");
  expect(message).toContain("At 0,0 · 390×844 · Full");
});

it("keeps stale prototype notes separate after a reload or target change", () => {
  setup();
  fireEvent.click(screen.getByText("Cart"));
  const frame = screen.getByTitle("Preview target");
  expect(frame.getAttribute("src")).toBe("http://render.localhost/prototype1");
  fireEvent.load(frame);
  fireEvent.click(screen.getByText("Inspect"));
  pin("Cart note");
  fireEvent.load(frame);
  expect(screen.getByText(/Stale/)).toBeTruthy();
  expect(screen.queryByText("Send feedback")).toBeNull();
  open("http://127.0.0.1:8080/");
  expect(screen.queryByDisplayValue("Cart note")).toBeNull();
});

it("rejects remote hosts, credentials, query strings and privileged URLs", () => {
  setup();
  for (const url of ["https://example.org", "http://user:pass@localhost:3000", "http://localhost/?token=secret", "ipc://localhost"]) {
    open(url);
    expect(screen.queryByTitle("Preview target")).toBeNull();
  }
});

it("delivers edited notes only to the open thread without attachments", async () => {
  const calls = api(SAMPLE_THREAD);
  const id = SAMPLE_THREAD.meta.id;
  render(<App api={calls} initial={{ kind: "thread", id }} />);
  await pickInThreadMenu("Preview the app");
  open("http://localhost:3000/");
  fireEvent.click(screen.getByText("Inspect"));
  pin("Discard");
  fireEvent.click(screen.getByText("Remove"));
  pin("Original");
  fireEvent.change(screen.getByLabelText("Comment 1"), { target: { value: "Edited" } });
  pin("Second");
  fireEvent.click(screen.getByText("Send feedback"));
  await waitFor(() => expect(calls.sendMessage).toHaveBeenCalledWith(id, expect.stringMatching(/Edited[\s\S]*Second/), []));
  expect(calls.sendMessage).not.toHaveBeenCalledWith(id, expect.stringMatching(/Original|Discard/), []);
});
