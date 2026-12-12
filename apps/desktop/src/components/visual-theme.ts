const tokens = [
  "--background", "--foreground", "--muted", "--muted-foreground", "--border", "--primary",
  "--primary-foreground", "--card", "--card-foreground", "--accent", "--accent-foreground", "--ring", "--destructive",
  "--chart-1", "--chart-2", "--chart-3", "--chart-4", "--chart-5", "--chart-6",
  "--font-sans", "--font-heading", "--font-mono", "--radius",
];

export function visualTheme() {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const variables = Object.fromEntries(tokens.map((key) => [key, css.getPropertyValue(key).trim()]));
  return { variables, dark: root.classList.contains("dark") };
}

export function observeTheme(update: () => void) {
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  return () => observer.disconnect();
}
