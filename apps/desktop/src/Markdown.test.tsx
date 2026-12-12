import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { Markdown } from "./components/markdown";

afterEach(cleanup);

it("spec 75: keeps web links, and shows local links and images as their words", () => {
  render(<Markdown text={"See [the docs](https://example.com), [the shot](C:/shots/a.png) and ![a chart](chart.png)."} />);
  expect(screen.getByRole("link", { name: "the docs" }).getAttribute("href")).toBe("https://example.com");
  expect(screen.queryByRole("link", { name: "the shot" })).toBeNull();
  expect(screen.getByText("the shot").tagName).toBe("SPAN");
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByText("a chart")).toBeTruthy();
});
