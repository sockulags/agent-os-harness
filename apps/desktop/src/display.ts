import { useSyncExternalStore } from "react";

import { read, write } from "./pages/localDraft";
import { followColorScheme } from "./theme/tokens";

/** How the app looks on this computer. Kept in the browser store: no agent or project reads it. */
export const DISPLAY = {
  theme: { label: "Theme", options: [["system", "System"], ["light", "Light"], ["dark", "Dark"]] },
  text: { label: "Text size", options: [["small", "Small"], ["normal", "Normal"], ["large", "Large"]] },
  density: { label: "Density", options: [["comfortable", "Comfortable"], ["compact", "Compact"]] },
} as const;
export type DisplayKey = keyof typeof DISPLAY;
const DEFAULTS: Record<DisplayKey, string> = { theme: "system", text: "normal", density: "comfortable" };
const TEXT: Record<string, string> = { small: "93.75%", normal: "", large: "112.5%" };

const listeners = new Set<() => void>();
const keyOf = (name: DisplayKey) => `harness.display.${name}`;
let unfollow: (() => void) | undefined;

export function display(name: DisplayKey): string {
  const saved = read(keyOf(name));
  return DISPLAY[name].options.some(([value]) => value === saved) ? saved : DEFAULTS[name];
}

/** `forced` is the preview's `?theme=`, which wins over the saved choice. */
export function applyDisplay(forced: string | null = new URLSearchParams(location.search).get("theme")): void {
  unfollow?.();
  unfollow = followColorScheme(forced ?? display("theme"));
  const root = document.documentElement;
  root.style.fontSize = TEXT[display("text")] ?? "";
  // Every gap and padding in the app is a multiple of this one length.
  root.style.setProperty("--spacing", display("density") === "compact" ? "0.22rem" : "");
}

export function setDisplay(name: DisplayKey, value: string): void {
  write(keyOf(name), value === DEFAULTS[name] ? "" : value);
  applyDisplay();
  for (const listener of listeners) listener();
}

/** Another Harness window, such as the file viewer, follows a change made in this one. */
export function followDisplay(): void {
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key.startsWith("harness.display.")) applyDisplay();
  });
}

export function useDisplay(name: DisplayKey): string {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => display(name));
}
