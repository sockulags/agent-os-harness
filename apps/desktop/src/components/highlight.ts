import { bundledLanguages, createHighlighterCore } from "shiki/bundle/web";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

const highlighter = createHighlighterCore({
  themes: [import("shiki/themes/github-light.mjs"), import("shiki/themes/github-dark.mjs")],
  langs: [],
  engine: createJavaScriptRegexEngine(),
});

const languages = {
  ...bundledLanguages,
  rust: () => import("shiki/langs/rust.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  powershell: () => import("shiki/langs/powershell.mjs"),
  csharp: () => import("shiki/langs/csharp.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
};

export async function highlight(code: string, language: string) {
  const lang = language === "rs" ? "rust" : language.toLowerCase();
  if (!Object.hasOwn(languages, lang)) return;
  const renderer = await highlighter;
  if (!renderer.getLoadedLanguages().includes(lang)) await renderer.loadLanguage(languages[lang as keyof typeof languages]());
  return renderer.codeToTokensWithThemes(code, { lang, themes: { light: "github-light", dark: "github-dark" } });
}
