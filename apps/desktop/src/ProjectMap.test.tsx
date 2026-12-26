import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MapControl, ProjectMap } from "./pages/ProjectMap";

afterEach(cleanup);

it("does not start mapping on mount, remembers decline and allows later opt-in", async () => {
  const request = vi.fn().mockResolvedValueOnce("Ask").mockResolvedValueOnce("Declined")
    .mockResolvedValueOnce("Declined").mockResolvedValueOnce("Enabled");
  const prompt = render(<ProjectMap id="one" request={request}><MapControl /></ProjectMap>);
  fireEvent.click(await screen.findByText("No thanks"));
  expect(request.mock.calls).toEqual([["one", null], ["one", "Decline"]]);
  prompt.unmount();
  render(<ProjectMap id="two" request={request}><MapControl /></ProjectMap>);
  fireEvent.click(await screen.findByText("Make a map"));
  expect(await screen.findByText("Agents use a map of this folder.")).toBeTruthy();
  expect(request).toHaveBeenLastCalledWith("two", "Enable");
});
