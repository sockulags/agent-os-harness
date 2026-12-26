import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { api } from "./fixtures/threadApi";
import { SAMPLE_META, SAMPLE_CHOICES, SAMPLE_THREAD } from "./fixtures/sample-thread";
import { threadSelection } from "./threadSelection";

afterEach(() => { cleanup(); localStorage.clear(); });

it("waits for the Opus selection when the user immediately sends from Astra", async () => {
  const models = [{id:"astra",name:"Astra"}, {id:"default",name:"Opus"}, {id:"sonnet",name:"Sonnet"}];
  const claude = SAMPLE_CHOICES.find(agent => agent.provider === "claude")!;
  const view = { ...SAMPLE_THREAD, meta:{ ...SAMPLE_META, model:"astra" }, turnRunning:false };
  let release!: () => void;
  const changed = new Promise<void>(resolve => { release = resolve; });
  const calls = api(view, {
    mainAgents: async () => [{...claude, models, allModels:models, defaultModel:"sonnet"}],
    changeChoice: vi.fn(() => changed),
  });
  render(<App api={calls} initial={{kind:"thread", id:view.meta.id}} />);
  const button = await screen.findByRole("button", {name: /^Model, effort and permissions:/ });
  await waitFor(() => expect(button.textContent).toContain("Astra"));
  fireEvent.click(button);
  fireEvent.click(await screen.findByRole("menuitemradio", {name:"Opus"}));
  expect(calls.changeChoice).toHaveBeenCalledWith(view.meta.id, expect.objectContaining({model:"default"}));
  fireEvent.change(screen.getByLabelText("Message"), {target:{value:"continue"}});
  fireEvent.click(screen.getByRole("button", {name:"Send"}));
  expect(calls.sendMessage).not.toHaveBeenCalled();
  await act(async () => { release(); await changed; });
  await waitFor(() => expect(calls.sendMessage).toHaveBeenCalledOnce());
});

it("keeps a failed model change from sending the draft on the previous model", async () => {
  const picks=threadSelection();
  const send=vi.fn(async () => {});
  const change=picks.select("one",async () => {throw Error("unavailable");});
  const sent=picks.after("one",send);
  await picks.after("two",async () => {});
  await expect(change).rejects.toThrow("unavailable");
  await expect(sent).rejects.toThrow("unavailable");
  expect(send).not.toHaveBeenCalled();
  await picks.after("one",send);
  expect(send).toHaveBeenCalledOnce();
});

it("shows the live model name in the button and the checked row after resuming", async () => {
  const models = [{id:"default",name:"Opus"}, {id:"strong",name:"Sonnet"}];
  const claude = SAMPLE_CHOICES.find(agent => agent.provider === "claude")!;
  const view = { ...SAMPLE_THREAD, meta:{ ...SAMPLE_META, model:"strong", confirmedModelName:"Opus" } };
  const calls = api(view, { mainAgents: async () => [{...claude, models, allModels:models}] });
  render(<App api={calls} initial={{kind:"thread", id:view.meta.id}} />);
  const button = await screen.findByRole("button", {name: /^Model, effort and permissions:/ });
  expect(button.textContent).toContain("Opus");
  fireEvent.click(button);
  const selected = await screen.findByRole("menuitemradio", {name:"Opus"});
  expect(selected.getAttribute("aria-checked")).toBe("true");
});
