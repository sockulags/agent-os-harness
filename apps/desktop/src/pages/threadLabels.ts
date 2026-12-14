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
