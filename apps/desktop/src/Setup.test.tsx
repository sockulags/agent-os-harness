import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { App } from "./App";
import { SAMPLE_THREAD } from "./fixtures/sample-thread";
import { api } from "./fixtures/threadApi";

afterEach(() => { cleanup(); localStorage.clear(); });

const button = () => screen.findByRole("button", { name: /^Model, effort and permissions:/ });
const pick = async (...names: RegExp[]) => {
  fireEvent.click(await button());
  for (const name of names) fireEvent.click(await screen.findByRole("menuitemradio", { name }));
};

it("starts the next thread with the setup of the last one", async () => {
  const first = render(<App api={api()} restore />);
  await pick(/^gpt-5.5$/, /^Ask me/);
  first.unmount();
  render(<App api={api()} restore />);
  const text = (await button()).textContent;
  expect(text).toContain("gpt-5.5");
  expect(text).toContain("Ask me");
});

it("never carries full permissions over to the next thread", async () => {
  const first = render(<App api={api()} restore />);
  await pick(/^Full/);
  expect((await button()).textContent).toContain("Full");
  first.unmount();
  render(<App api={api()} restore />);
  expect((await button()).textContent).toContain("Auto");
});

it("follows a new default in the settings", async () => {
  const first = render(<App api={api()} restore />);
  await pick(/^Auto/, /^Ask me/, /^Auto/);
  first.unmount();
  render(<App api={api(SAMPLE_THREAD, { defaultTrust: async () => "ask" })} restore />);
  expect((await button()).textContent).toContain("Ask me");
});
