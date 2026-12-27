import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { App } from "./App";
import { api } from "./fixtures/threadApi";
import { SAMPLE_META } from "./fixtures/sample-thread";

afterEach(cleanup);

it("uses a single conversation with trust controls in both composers", async () => {
  for (const initial of [{ kind: "new" as const }, { kind: "thread" as const, id: SAMPLE_META.id }]) {
    const app = render(<App api={api()} initial={initial} />);
    await screen.findByRole("button", { name: /^Model:/ });
    await screen.findByRole("button", { name: /^Effort:/ });
    await screen.findByRole("button", { name: /^Permissions:/ });
    expect(screen.queryByRole("group", { name: "Conversation mode" })).toBeNull();
    app.unmount();
  }
});
