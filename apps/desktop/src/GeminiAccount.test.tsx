import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MatrixPage } from "./pages/MatrixPage";
import { SAMPLE_MATRIX } from "./sample-matrix";

afterEach(cleanup);

const idle = { running: false, provider: null, error: null, lines: [] };
const button = (name: string) => screen.getByRole("button", { name });

it("keeps local account actions separate from model prompts before the first probe", async () => {
  const account = vi.fn(async (signIn: boolean) => signIn ? "Account confirmed" : "No local account");
  const probe = vi.fn();
  render(<MatrixPage loaded={{ state: "ready", matrix: null }} probe={idle}
    onGeminiAccount={account} onRunProbe={probe} />);
  expect(account).not.toHaveBeenCalled();
  fireEvent.click(button("Check sign-in"));
  await screen.findByText("No local account");
  fireEvent.click(button("Sign in with Google"));
  await screen.findByText("Account confirmed");
  expect(account.mock.calls).toEqual([[false], [true]]);
  expect(probe).not.toHaveBeenCalled();
  fireEvent.click(button("Test Gemini"));
  expect(probe).toHaveBeenCalledWith("gemini");
});

it("shows one account panel by the Gemini report and recovers after a failed sign-in", async () => {
  const agent = "Antigravity ACP Server 1.5.32";
  const loaded = { state: "ready" as const, matrix: { ...SAMPLE_MATRIX, providers:
    SAMPLE_MATRIX.providers.map(p => p.provider === "gemini" ? { ...p, agent, status: "notSignedIn" as const } : p) } };
  const account = vi.fn().mockRejectedValueOnce("Check the installed CLI").mockResolvedValue("Signed in");
  const props = { loaded, onGeminiAccount: account, onRunProbe: vi.fn() };
  const page = render(<MatrixPage {...props} probe={idle} />);
  expect(screen.getAllByRole("group", { name: "Antigravity account" })).toHaveLength(1);
  screen.getByText(agent);
  fireEvent.click(button("Sign in with Google"));
  await screen.findByText("Check the installed CLI.");
  fireEvent.click(button("Check sign-in"));
  await screen.findByText("Signed in");
  expect(screen.queryByText("Check the installed CLI.")).toBeNull();
  page.rerender(<MatrixPage {...props} probe={{ ...idle, running: true }} />);
  expect(button("Sign in with Google").hasAttribute("disabled")).toBe(true);
  expect(button("Check sign-in").hasAttribute("disabled")).toBe(true);
});
