import { expect, it } from "vitest";

import { showSteps, stepCount, transitionOf } from "./motion";

function slide(html: string, body = "") {
  document.body.innerHTML = `<section>${html}</section>`;
  if (body) document.body.setAttribute("data-transition", body);
  else document.body.removeAttribute("data-transition");
  return document.querySelector("section")!;
}

it("shows what each click brings, in the order of the numbers", () => {
  const node = slide('<i data-step="10">c</i><i data-step="2">a</i><i data-step="2">b</i><i>always</i>');
  const on = () => [...node.querySelectorAll("[data-squad-on]")].map((one) => one.textContent).join("");
  expect(stepCount(node)).toBe(2);
  showSteps(node, 0, true);
  expect(on()).toBe("");
  showSteps(node, 1, true);
  expect(on()).toBe("ab");
  showSteps(node, Infinity, false);
  expect(on()).toBe("cab");
  showSteps(node, 1, false);
  expect(on()).toBe("ab");
});

it("takes the slide's own transition before the one for all", () => {
  expect(transitionOf(slide("", "fade"))).toBe("fade");
  const node = slide("", "fade");
  node.setAttribute("data-transition", "morph");
  expect(transitionOf(node)).toBe("morph");
  node.setAttribute("data-transition", "spin");
  expect(transitionOf(node)).toBe("none");
});
