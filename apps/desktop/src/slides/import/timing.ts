import type { Missed } from "./media";
import { all, kid, kids, num, text } from "./xml";

/** How a slide comes in, as one of the ways that the slides here know. */
export function readTransition(slide: Element, missed: Missed): string | null {
  const found = all(slide, "transition").filter((one) => one.parentElement === slide || /^(Choice|Fallback)$/.test(one.parentElement?.localName ?? ""));
  if (!found.length) return null;
  const names = found.flatMap((one) => [...one.children].map(({ localName }) => localName)).filter((name) => name !== "sndAc" && name !== "extLst");
  if (names.includes("morph")) return "morph";
  const name = names.find((one) => one !== "fade") ?? names[0];
  if (!name || name === "cut") return null;
  if (name === "fade" || name === "dissolve") return "fade";
  if (/^(push|cover|pull|pan|conveyor|ferris|gallery|flythrough|reveal)$/.test(name)) {
    if (name !== "push") missed.add("Some transitions, now a push or a fade");
    return "push";
  }
  missed.add("Some transitions, now a push or a fade");
  return "fade";
}

const ENTER: Record<string, string> = { 23: "zoom", 53: "zoom", 31: "zoom", 42: "rise", 37: "rise", 47: "rise", 26: "rise", 30: "rise" };
/** From which side something flies in, as the bits that Office uses. */
const FLY: Record<string, string> = { 1: "fade", 2: "right", 4: "rise", 8: "left" };

export interface Steps { shapes: Map<string, Record<string, string>>; paragraphs: Map<string, Map<number, Record<string, string>>> }

/** The clicks that bring things onto the slide. What moves or leaves again is not brought along. */
export function readSteps(slide: Element, missed: Missed): Steps {
  const steps: Steps = { shapes: new Map(), paragraphs: new Map() };
  const main = all(kid(slide, "timing"), "cTn").find((one) => text(one, "nodeType") === "mainSeq");
  let click = 0;
  for (const group of kids(kid(main, "childTnLst"), "par")) {
    // Film and sound play with their slide or step anyway.
    const effects = all(group, "cTn").filter((one) => one.hasAttribute("presetClass") && text(one, "presetClass") !== "mediacall");
    const waits = effects.some((one) => text(one, "nodeType") === "clickEffect");
    const comes = effects.filter((one) => text(one, "presetClass") === "entr");
    if (comes.length < effects.length) missed.add("Animations that move, stress or remove something");
    const fresh = comes.flatMap((effect) => {
      const target = all(effect, "spTgt")[0];
      const id = text(target, "spid");
      if (!id || steps.shapes.has(id)) return [];
      const range = kid(target, "txEl", "pRg");
      const from = num(range, "st");
      if (from !== null && steps.paragraphs.get(id)?.has(from)) return [];
      const preset = text(effect, "presetID") ?? "";
      const enter = preset === "2" || preset === "12" ? FLY[text(effect, "presetSubtype") ?? ""] ?? "rise" : ENTER[preset] ?? "fade";
      return [{ id, from, to: Math.min(num(range, "end") ?? from ?? 0, (from ?? 0) + 200), enter }];
    });
    // What starts by itself is there when the slide comes.
    if (!waits && click === 0) { if (fresh.length) missed.add("Animations that start by themselves, now shown from the start"); continue; }
    if (!fresh.length) continue;
    if (waits) click++;
    for (const { id, from, to, enter } of fresh) {
      const attrs: Record<string, string> = { "data-step": String(click), ...enter === "fade" ? {} : { "data-enter": enter } };
      if (from === null) steps.shapes.set(id, attrs);
      else {
        const lines = steps.paragraphs.get(id) ?? new Map<number, Record<string, string>>();
        for (let at = from; at <= to; at++) lines.set(at, attrs);
        steps.paragraphs.set(id, lines);
      }
    }
  }
  return steps;
}
