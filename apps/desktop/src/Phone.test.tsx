// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { PhoneAccess } from "./api";
import type { RemoteStatus } from "./contracts/RemoteStatus";
import { PhonePage } from "./pages/PhonePage";
import { PairPage } from "./remote/PairPage";

afterEach(cleanup);

const off: RemoteStatus = { enabled: false, address: null, problem: null, help: null, warnings: [], devices: [] };
const on: RemoteStatus = { ...off, enabled: true, address: "https://pc.ts.net:47817" };

it("turns on, says what Tailscale needs, shows a code and hides it once a phone pairs", async () => {
  let status = off;
  let changed = () => {};
  const phone: PhoneAccess = {
    status: async () => status,
    enable: async () => status = { ...on, address: null, problem: "Install Tailscale", help: "https://tailscale.com/download" },
    pair: async () => ({ url: "x", qr: "<svg/>", expiresAt: Date.now() / 1000 + 600 }),
    forget: async () => status = on,
    onChanged: callback => { changed = callback; return () => {}; },
  };
  render(<PhonePage phone={phone} />);
  fireEvent.click(await screen.findByRole("button", { name: "Turn on phone access" }));
  await screen.findByText("Install Tailscale");
  expect(screen.queryByRole("button", { name: "Show QR code" })).toBeNull();
  status = on;
  changed();
  fireEvent.click(await screen.findByRole("button", { name: "Show QR code" }));
  await screen.findByRole("img", { name: "QR code that pairs a phone" });
  status = { ...on, warnings: ["May sleep"], devices: [{ id: "a", name: "iPhone", pairedAt: 1, seenAt: 1 }] };
  changed();
  fireEvent.click(await screen.findByRole("button", { name: "Remove iPhone" }));
  screen.getByText("May sleep");
  await screen.findByText("No phones yet.");
  expect(screen.queryByRole("img")).toBeNull();
});

it("leaves the code for the Home Screen app when opened in an iPhone tab", async () => {
  const pair = vi.fn(async () => { throw new Error("This code is used"); });
  const { rerender } = render(<PairPage code="c" tab pair={pair} onPaired={() => {}} />);
  screen.getByText("Add Harness to your Home Screen");
  expect(pair).not.toHaveBeenCalled();
  rerender(<PairPage code="c" tab={false} pair={pair} onPaired={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  expect((await screen.findByRole("alert")).textContent).toContain("This code is used");
});
