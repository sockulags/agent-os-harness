import { message } from "@/lib/utils";
import { list, object, text } from "../diagram-spec";

// A part names what it shows, never how it looks. Squad draws it.

export const PARTS = ["difference", "steps", "choice"] as const;
export type PartName = (typeof PARTS)[number];
export const isPart = (language: string | undefined): language is PartName => PARTS.some((part) => part === language);

export type Side = { label: string; image?: string; amount?: number };
export type DifferenceSpec = { part: "difference"; title: string; before: Side; after: Side; unit?: string; say?: string };
export type StepSpec = { title: string; text?: string; icon?: string };
export type StepsSpec = { part: "steps"; title: string; steps: StepSpec[] };
export type OptionSpec = { name: string; facts: Record<string, string>; recommended: boolean };
export type ChoiceSpec = { part: "choice"; title: string; options: OptionSpec[]; facts: string[]; say?: string };
export type PartSpec = DifferenceSpec | StepsSpec | ChoiceSpec;

const MAX_STEPS = 7;
const MAX_OPTIONS = 4;

function side(value: unknown, where: "before" | "after"): Side {
  const raw = object(value, where);
  const label = text(raw.label, `${where}.label`, false) ?? (where === "before" ? "Before" : "After");
  const image = text(raw.image, `${where}.image`, false);
  if (image) return { label, image };
  const { amount } = raw;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) throw new Error(`${where} needs an image, or an amount that is a number from 0.`);
  return { label, amount };
}

function difference(root: Record<string, unknown>, title: string): DifferenceSpec {
  const before = side(root.before, "before"), after = side(root.after, "after");
  if (Boolean(before.image) !== Boolean(after.image)) throw new Error("before and after must both be images or both be amounts.");
  if (!before.image && !before.amount && !after.amount) throw new Error("Both amounts are 0, so there is no difference to show.");
  return { part: "difference", title, before, after, unit: text(root.unit, "unit", false), say: text(root.say, "say", false) };
}

function steps(root: Record<string, unknown>, title: string): StepsSpec {
  const items = list(root.steps, "steps").map((value, at): StepSpec => {
    const step = object(value, `steps[${at}]`);
    return { title: text(step.title, `steps[${at}].title`, true)!, text: text(step.text, `steps[${at}].text`, false), icon: text(step.icon, `steps[${at}].icon`, false) };
  });
  if (items.length < 2 || items.length > MAX_STEPS) throw new Error(`steps holds 2 to ${MAX_STEPS} steps.`);
  return { part: "steps", title, steps: items };
}

function choice(root: Record<string, unknown>, title: string): ChoiceSpec {
  const options = list(root.options, "options").map((value, at): OptionSpec => {
    const option = object(value, `options[${at}]`);
    const facts = Object.entries(option.facts === undefined ? {} : object(option.facts, `options[${at}].facts`));
    return {
      name: text(option.name, `options[${at}].name`, true)!,
      facts: Object.fromEntries(facts.map(([fact, answer]) => [fact, text(answer, `options[${at}].facts.${fact}`, false) ?? "–"])),
      recommended: option.recommended === true,
    };
  });
  if (options.length < 2 || options.length > MAX_OPTIONS) throw new Error(`options holds 2 to ${MAX_OPTIONS} options.`);
  if (new Set(options.map(({ name }) => name)).size !== options.length) throw new Error("Two options share a name.");
  if (options.filter(({ recommended }) => recommended).length > 1) throw new Error("Recommend one option at most.");
  return { part: "choice", title, options, facts: [...new Set(options.flatMap(({ facts }) => Object.keys(facts)))], say: text(root.say, "say", false) };
}

export function parsePart(part: PartName, source: string): PartSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch (error) {
    throw new Error(`A ${part} block holds JSON: ` + message(error));
  }
  const root = object(raw, "The block");
  const title = text(root.title, "title", true)!;
  if (part === "difference") return difference(root, title);
  return part === "steps" ? steps(root, title) : choice(root, title);
}
