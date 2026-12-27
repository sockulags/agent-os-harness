import type { ThreadView } from "../contracts/ThreadView";
export function short(text: string, length = 140): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > length ? `${line.slice(0, length - 1)}…` : line;
}

/** `{"path":"a.md"}` reads as `a.md`: the values, without the JSON around them. */
export function argumentsLine(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return short(
        Object.values(parsed as Record<string, unknown>)
          .map((value) => (typeof value === "string" ? value : JSON.stringify(value)))
          .join(" · "),
        80,
      );
    }
  } catch {
    // Not JSON: shown as it is.
  }
  return short(text, 80);
}

/** 18200 reads as 18.2k. */
export function compact(count: number): string {
  return count < 1000 ? String(count) : `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k`;
}

/** Spec 73: what Enter and Ctrl+Enter do now. */
export function sendHint(view: ThreadView): string {
  if (!view.turnRunning) return "Enter sends · Shift+Enter new line";
  return view.followUp === "steer" ? "Enter adds to this turn · Ctrl+Enter after it" : "Enter sends after this turn · Ctrl+Enter adds to it";
}

/** `"a"` reads as a, and a missing value as unset. */
export function settingValue(json: string | null): string {
  if (json === null) return "unset";
  return short(json.startsWith('"') ? (JSON.parse(json) as string) : json, 60);
}
