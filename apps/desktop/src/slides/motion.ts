export type Transition = "none" | "fade" | "push" | "morph";
const KINDS: readonly string[] = ["fade", "push", "morph"];
const STEP = "data-step";
const ON = "data-squad-on";
const EASE = "cubic-bezier(.2, .7, .2, 1)";
const LENGTH = { fade: 350, push: 500, morph: 650, step: 400 };

/** What waits for a click is there but not seen, so that nothing moves when it comes. */
export const PRESENTED = `[${STEP}]:not([${ON}]), [${STEP}]:not([${ON}]) * { visibility: hidden !important; animation: none !important; }`;

const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const order = (node: Element) => Number(node.getAttribute(STEP)) || 1;
const waiting = (slide: Element) => [...slide.querySelectorAll<HTMLElement>(`[${STEP}]`)];

/** How many clicks the slide takes before the next one comes. */
export const stepCount = (slide: Element) => new Set(waiting(slide).map(order)).size;

export function transitionOf(slide: Element): Transition {
  const name = slide.getAttribute("data-transition") ?? slide.ownerDocument.body.getAttribute("data-transition") ?? "";
  return KINDS.includes(name) ? name as Transition : "none";
}

/** So far from where it belongs, which may itself be a place the user has moved it to. */
function off(node: Element, x: number, y: number) {
  const { translate } = node.ownerDocument.defaultView!.getComputedStyle(node);
  const [left = "0px", top = "0px"] = !translate || translate === "none" ? [] : translate.split(/ (?![^(]*\))/);
  return `calc(${left} + ${x}px) calc(${top} + ${y}px)`;
}

/** Shows what the first `count` clicks bring. Only what just came moves in. */
export function showSteps(slide: Element, count: number, moves: boolean) {
  const nodes = waiting(slide);
  const shown = new Set([...new Set(nodes.map(order))].sort((a, b) => a - b).slice(0, count));
  for (const node of nodes) {
    const before = node.hasAttribute(ON);
    const now = shown.has(order(node));
    node.toggleAttribute(ON, now);
    if (!now || before || !moves || calm() || node.getAnimations?.().length) continue;
    const from = { fade: {}, rise: { translate: off(node, 0, 40) }, left: { translate: off(node, -60, 0) }, right: { translate: off(node, 60, 0) }, zoom: { scale: "0.85" } }[node.getAttribute("data-enter") ?? "fade"] ?? {};
    node.animate?.([{ opacity: 0, ...from }, {}], { duration: LENGTH.step, easing: EASE });
  }
}

/** A slide that is edited stands still, as it looks when everything has moved in. */
export function standStill(page: Document) {
  for (const animation of page.getAnimations?.() ?? []) {
    // One without an end cannot be finished.
    if (animation.effect?.getComputedTiming().endTime === Infinity) animation.cancel();
    else animation.finish();
  }
}

interface Layer { box: HTMLElement; slide: Element }

function morph(old: Element, next: Element) {
  const name = (node: Element) => node.getAttribute("data-morph")!;
  const before = new Map([...old.querySelectorAll("[data-morph]")].map((node) => [name(node), node]));
  const options = { duration: LENGTH.morph, easing: "cubic-bezier(.5, 0, .1, 1)" };
  const view = old.ownerDocument.defaultView!;
  const nextView = next.ownerDocument.defaultView!;
  const running = [next.animate([{ backgroundColor: view.getComputedStyle(old).backgroundColor }, {}], options)];
  const paired = [...next.querySelectorAll("[data-morph]")].filter((node) => before.has(name(node)));
  for (const node of paired) {
    const from = before.get(name(node))!;
    const a = from.getBoundingClientRect();
    const b = node.getBoundingClientRect();
    if (!a.width || !b.width || !b.height) continue;
    const style = view.getComputedStyle(from);
    const nextStyle = nextView.getComputedStyle(node);
    // Words keep their shape, also where the two break their lines in different places.
    const size = node.textContent?.trim() ? parseFloat(style.fontSize) / parseFloat(nextStyle.fontSize) : 0;
    running.push(node.animate([{
      transformOrigin: "0 0", transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${size || a.width / b.width}, ${size || a.height / b.height})`,
      color: style.color, backgroundColor: style.backgroundColor,
    }, { transformOrigin: "0 0", transform: "none" }], options));
  }
  const fadeIn = (parent: Element) => {
    for (const node of parent.children) {
      if (paired.includes(node)) continue;
      if (paired.some((one) => node.contains(one))) fadeIn(node);
      else running.push(node.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, {}], options));
    }
  };
  fadeIn(next);
  return running;
}

/** Brings the next slide in over the one before. Resolves when that one is no longer seen. */
export async function bringIn(kind: Transition, old: Layer, next: Layer): Promise<void> {
  if (kind === "none" || calm() || !next.box.animate) return;
  const options = { duration: LENGTH[kind], easing: EASE };
  const running = kind === "morph" ? morph(old.slide, next.slide)
    : kind === "push" ? [
      old.box.animate([{}, { transform: "translateX(-100%)" }], { ...options, fill: "forwards" }),
      next.box.animate([{ transform: "translateX(100%)" }, {}], options),
    ] : [next.box.animate([{ opacity: 0 }, {}], options)];
  await Promise.allSettled(running.map(({ finished }) => finished));
}

