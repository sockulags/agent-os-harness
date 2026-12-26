import { createContext, lazy, Suspense, useContext, useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";

import { cn } from "@/lib/utils";
import { CodeBlock } from "./code-block";
import { Diagram } from "./diagram";
import { DataTable } from "./data-table";

export { CodeBlock };
/** A whole path is mostly folders, so the text names the file and keeps the rest in the tooltip. */
function InlineCode({ children }: { children?: ReactNode }) {
  const text = String(children);
  const file = /^(?:[A-Za-z]:\\|\/)(?:[^\\/\n]+[\\/]){2,}([^\\/\n]+\.\w+)$/.exec(text)?.[1];
  const shown = file ?? text;
  return <code className={cn("rounded-md bg-muted px-1 py-0.5", shown.length < 36 && "whitespace-nowrap")} title={file ? text : undefined}>{file ?? children}</code>;
}

const RichMarkdown = lazy(() => import("./rich-markdown"));

const components: Components = {
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children, node }) => {
    const text = String(children).replace(/\n$/, "");
    const language = /language-(\S+)/.exec(className ?? "")?.[1];
    if (language === "mermaid" || language === "svg" || language === "diagram") return <Diagram source={text} language={language} />;
    // A fenced block, with or without a language; inline code has no newline and no language.
    if (language || String(children).endsWith("\n")) {
      const meta = (node?.data as { meta?: string } | undefined)?.meta ?? null;
      return <CodeBlock language={language ?? ""} file={meta} code={text} />;
    }
    return <InlineCode>{children}</InlineCode>;
  },
  // Spec 75: a link to a local file goes nowhere in the app; the file shows under the message.
  a: ({ children, href }) =>
    href && /^(https?:|mailto:)/i.test(href) ? (
      <a href={href} className="text-primary underline-offset-4 hover:underline" target="_blank" rel="noreferrer">
        {children}
      </a>
    ) : (
      <span title={href}>{children}</span>
    ),
  // Images show under the message, from the paths it names; inline only their words stay.
  img: ({ alt }) => (alt ? <span className="text-muted-foreground">{alt}</span> : null),
  ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5">{children}</ol>,
  h1: ({ children }) => <h4 className="font-heading font-semibold">{children}</h4>,
  h2: ({ children }) => <h4 className="font-heading font-semibold">{children}</h4>,
  h3: ({ children }) => <h4 className="font-heading font-semibold">{children}</h4>,
  blockquote: ({ children }) => <blockquote className="border-l-2 pl-3 text-muted-foreground">{children}</blockquote>,
  table: ({ children }) => <DataTable>{children}</DataTable>,
  details: ({ children, open }) => <details open={open} className="rounded-xl border px-3 py-2 [&_summary]:cursor-pointer [&_summary]:font-medium">{children}</details>,
};

// Streamed words are parsed again on every update, so a half-written diagram or code block
// would redraw with Mermaid or Shiki several times a second. Until the message is complete,
// fenced blocks show as plain text.
const liveComponents: Components = {
  ...components,
  code: ({ className, children }) => {
    const text = String(children).replace(/\n$/, "");
    const language = /language-(\S+)/.exec(className ?? "")?.[1];
    if (language || String(children).endsWith("\n")) return <CodeBlock language={language ?? ""} code={text} plain />;
    return <InlineCode>{children}</InlineCode>;
  },
};

type Plugins = NonNullable<Options["remarkPlugins"]>;
const LIVE_PLUGINS: Plugins = [remarkGfm];
const PlainPlugins = createContext<Plugins>(LIVE_PLUGINS);

function copyTree<T extends object>(tree: T): T | null {
  try { return structuredClone(tree); } catch { return null; }
}

// Retain one page of parsed source between thread switches. Rendering still handles links and media in the active thread.
export function MarkdownCache({ size, children }: { size: number; children: ReactNode }) {
  const plugins = useMemo<Plugins>(() => {
    const entries = new Map<string, object>();
    const memoize: Plugins[number] = function () {
      const parse = this.parser;
      if (!parse) return;
      this.parser = (text, file) => {
        const previous = entries.get(text);
        const hit = previous && copyTree(previous);
        if (hit) return hit as ReturnType<typeof parse>;
        const tree = parse(text, file);
        const copy = Number.isSafeInteger(size) && size > 0 && copyTree(tree);
        if (copy) {
          if (entries.size >= size) entries.delete(entries.keys().next().value!);
          entries.set(text, copy);
        }
        return tree;
      };
    };
    return [remarkGfm, memoize];
  }, [size]);
  return <PlainPlugins.Provider value={plugins}>{children}</PlainPlugins.Provider>;
}

/** An agent's reply: Markdown with GitHub tables and lists; raw HTML stays text. `live` is a
 * reply still being written. */
export function Markdown({ text, className, live = false }: { text: string; className?: string; live?: boolean }) {
  const plugins = useContext(PlainPlugins);
  const plain = <ReactMarkdown remarkPlugins={live ? LIVE_PLUGINS : plugins} components={live ? liveComponents : components}>{text}</ReactMarkdown>;
  if (live) return <div className={cn("flex min-w-0 flex-col gap-3 leading-relaxed", className)}>{plain}</div>;
  return (
    <div className={cn("flex min-w-0 flex-col gap-3 leading-relaxed [&_.katex-display]:overflow-x-auto", className)}>
      {/\$[^$]*\$|<details\b/i.test(text) ? (
        <Suspense fallback={plain}><RichMarkdown text={text} components={components} /></Suspense>
      ) : plain}
    </div>
  );
}
