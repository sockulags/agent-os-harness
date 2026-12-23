// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { SettingsDialog } from "./components/settings-dialog";
import { NotificationsPage } from "./pages/NotificationsPage";
import { remoteApi } from "./remote/api";
import { remoteHost } from "./remote/host";
import type { PushAccess, PushState } from "./remote/push";
import { tauriApi } from "./api";

afterEach(cleanup);

const access = (state: PushState, rest: Partial<PushAccess> = {}): PushAccess =>
  ({ state: async () => state, enable: async () => "on", disable: async () => "off", ...rest });

it("turns on from a tap and off again, and says what went wrong", async () => {
  const enable = vi.fn<PushAccess["enable"]>().mockRejectedValueOnce(new Error("Could not reach your computer.")).mockResolvedValue("on");
  render(<NotificationsPage push={access("off", { enable })} />);
  const on = await screen.findByRole("button", { name: "Turn on notifications" });
  expect(enable).not.toHaveBeenCalled();
  fireEvent.click(on);
  await screen.findByText("Could not reach your computer.");
  fireEvent.click(await screen.findByRole("button", { name: "Turn on notifications" }));
  await screen.findByText("On for this phone");
  fireEvent.click(await screen.findByRole("button", { name: "Turn off" }));
  await screen.findByText("Off for this phone");
});

it.each([["denied", /does not allow/], ["tab", /Add to Home Screen/], ["unsupported", /iOS 16.4/]] as const)(
  "explains %s and offers no button that cannot work", async (state, text) => {
    render(<NotificationsPage push={access(state)} />);
    await screen.findByText(text);
    expect(screen.queryByRole("button")).toBeNull();
  });

it("shows the section on phones only", () => {
  expect(tauriApi.push).toBeUndefined();
  expect(remoteApi(remoteHost(), access("off")).push).toBeDefined();
  const dialog = (phone: boolean) => (
    <SettingsDialog section="settings" onSection={() => {}} onClose={() => {}} phone={!phone} notifications={phone}>x</SettingsDialog>
  );
  const { rerender } = render(dialog(true));
  screen.getByRole("button", { name: "Notifications" });
  expect(screen.queryByRole("button", { name: "Phone" })).toBeNull();
  rerender(dialog(false));
  expect(screen.queryByRole("button", { name: "Notifications" })).toBeNull();
});
