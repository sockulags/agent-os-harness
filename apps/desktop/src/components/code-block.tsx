import { MarkdownCopy } from "@/studio/entry";
import { IconCheck, IconCopy } from "@tabler/icons-react";
import { useEffect, useState, type CSSProperties } from "react";
import type { highlight } from "./highlight";

// Vite's import() helper searches the whole page each time, so a page of code blocks shares one.
let highlighter: Promise<typeof import("./highlight")> | undefined;
const loadHighlighter = () => highlighter ??= import("./highlight").catch((error: unknown) => {
  highlighter = undefined;
  throw error;
});

type Tokens = Awaited<ReturnType<typeof highlight>>;

/** `plain` leaves the code uncolored, for code that is still being written. */
export function CodeBlock({ language, file, code, plain = false }: { language: string; file?: string | null; code: string; plain?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<{ code: string; language: string; tokens: Tokens }>();
  const diff = language === "diff";
  useEffect(() => {
    if (plain || !language || diff || language === "text" || language === "mermaid") return;
    let active = true;
    void loadHighlighter().then(({ highlight }) => highlight(code, language)).then((tokens) => {
      if (active) setResult({ code, language, tokens });
    }).catch(() => { /* Keep the original text if a grammar cannot load. */ });
    return () => { active = false; };
  }, [code, language, diff, plain]);
  const tokens = result?.code === code && result.language === language ? result.tokens : undefined;
  return (
    <div className="not-prose my-1 min-w-0 overflow-hidden rounded-xl border bg-white text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100" data-kind="code">
      <div className="flex items-center gap-2 bg-muted px-3 py-1.5 text-xs text-muted-foreground">
        {file && <span className="truncate rounded-md bg-background px-2 py-0.5 text-foreground">{file}</span>}
        {language && <span>{language}</span>}
        {!plain && /^(md|markdown)$/i.test(language) && <MarkdownCopy file={file} code={code} />}
        <button type="button" className="tap min-h-6 max-sm:min-h-11 pointer-coarse:min-h-11 ml-auto flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:text-foreground" onClick={() => void navigator.clipboard?.writeText(code).then(() => setCopied(true))} onMouseLeave={() => setCopied(false)}>
          {copied ? <IconCheck className="size-3.5" /> : <IconCopy className="size-3.5" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre tabIndex={0} className="focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring overflow-x-auto pointer-coarse:whitespace-pre-wrap pointer-coarse:wrap-anywhere px-4 py-3 font-mono text-[0.87em] leading-6">
        {tokens ? tokens.map((line, i) => (
          <div key={i}>{line.length ? line.map(({ content, variants }, j) => (
            <span key={j} className="text-(color:--light) dark:text-(color:--dark)" style={{ "--light": variants.light?.color, "--dark": variants.dark?.color } as CSSProperties}>{content}</span>
          )) : " "}</div>
        )) : diff ? code.split("\n").map((line, index) => (
          <div key={index} className={line.startsWith("+") ? "-mx-4 bg-emerald-500/15 px-4 text-emerald-800 dark:text-emerald-300" : line.startsWith("-") ? "-mx-4 bg-red-500/15 px-4 text-red-800 dark:text-red-300" : ""}>{line || " "}</div>
        )) : code}
      </pre>
    </div>
  );
}
