export const kinds = ["docs", "slides", "md"] as const;
export type Kind = typeof kinds[number];
export const names = { docs: "Docs", slides: "Slides", md: "MD" };
export const layouts = ["Cover", "Content", "Statement"] as const;
export type Slide = { layout: typeof layouts[number]; title: string; body: string; notes: string };
export const themes = {
  Ocean: ["#003637", "#a9e3d8", "#fff9ec"],
  Ember: ["#501e2e", "#ffa480", "#fff1dc"],
  Iris: ["#27234f", "#c5b5ff", "#fffaff"],
  Ink: ["#19232d", "#d0dbe0", "#ffffff"],
} as const;
export type Deck = { kind: "slides"; theme: keyof typeof themes; slides: Slide[] };
export type Paper = { kind: "docs" | "md"; body: string };
export type Content = (Paper | Deck) & { title: string };
export type Request = { token: string; thread: string };
export type Draft = {
  id: string;
  updated: number;
  content: Content;
  pending?: Request;
  proposal?: Content;
};

export function slide(layout: Slide["layout"] = "Content"): Slide {
  return { layout, title: "", body: "", notes: "" };
}

export function blank(kind: Kind): Content {
  return kind === "slides"
    ? { kind, title: "", theme: "Ocean", slides: [slide("Cover")] }
    : { kind, title: "", body: "" };
}

export function titleOf(content: Content) {
  return content.title.trim() || (content.kind === "slides" ? content.slides[0]?.title.trim()
    : content.body.trim().split("\n")[0]?.replace(/^#+\s*/, "").slice(0, 80)) || "Untitled";
}

export function empty(content: Content) {
  return content.kind === "slides" ? content.slides.every(s => !s.title && !s.body && !s.notes) : !content.body;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// Agent output and local files are data only. Rebuild the fields we support.
export function parseContent(value: unknown): Content | null {
  if (!record(value) || typeof value.title !== "string") return null;
  const { kind, title, body } = value;
  if ((kind === "docs" || kind === "md") && typeof body === "string") return { kind, title, body };
  if (kind !== "slides" || !Array.isArray(value.slides) || !value.slides.length) return null;
  const slides: Slide[] = [];
  for (const item of value.slides) {
    if (!record(item) || typeof item.title !== "string" || typeof item.body !== "string" ||
      (item.notes !== undefined && typeof item.notes !== "string")) return null;
    const layout = layouts.find(l => l === item.layout) ?? (slides.length ? "Content" : "Cover");
    slides.push({ title: item.title, body: item.body, notes: item.notes ?? "", layout });
  }
  const theme = typeof value.theme === "string" && Object.hasOwn(themes, value.theme)
    ? value.theme as Deck["theme"] : "Ocean";
  return { kind, title, slides, theme };
}

export function parseSource(source: string, token?: string) {
  try {
    const value: unknown = JSON.parse(source);
    if (!record(value) || (token && value.request !== token)) return null;
    return parseContent(value);
  } catch {
    return null;
  }
}

export function identifier() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
}
