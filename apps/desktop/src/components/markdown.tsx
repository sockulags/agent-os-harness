import { IconCheck, IconCopy } from "@tabler/icons-react";
import { useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { cn } from "@/lib/utils";

/** A fenced block: dark, with its file or language as a tab, a copy button, and diff lines tinted. */
export function CodeBlock({ language, file, code }: { language: string; file: string | null; code: string }) {
  const [copied, setCopied] = useState(false);
  const diff = language === "diff";
  const copy = () => {
    void navigator.clipboard?.writeText(code).then(() => setCopied(true));
  };
  return (
    <div className="not-prose my-1 overflow-hidden rounded-2xl bg-zinc-950 text-zinc-100 dark:ring-1 dark:ring-white/10" data-kind="code">
      <div className="flex items-center gap-2 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-400">
        {file && <span className="rounded-md bg-zinc-800 px-2 py-0.5 text-zinc-200">{file}</span>}
        {language && <span>{language}</span>}
        <button type="button" className="ml-auto flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:bg-zinc-800 hover:text-zinc-200" onClick={copy} onMouseLeave={() => setCopied(false)}>
          {copied ? <IconCheck className="size-3.5" /> : <IconCopy className="size-3.5" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-3 font-mono text-[0.87em] leading-6">
        {code.split("\n").map((line, index) => (
          <div
            key={index}
            className={cn(
              "-mx-4 px-4",
              diff && line.startsWith("+") && "bg-emerald-500/15 text-emerald-300",
              diff && line.startsWith("-") && "bg-red-500/15 text-red-300",
            )}
          >
            {line || " "}
          </div>
        ))}
      </pre>
    </div>
  );
}

const components: Components = {
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children, node }) => {
    const text = String(children).replace(/\n$/, "");
    const language = /language-(\S+)/.exec(className ?? "")?.[1];
    // A fenced block, with or without a language; inline code has no newline and no language.
    if (language || text.includes("\n")) {
      const meta = (node?.data as { meta?: string } | undefined)?.meta ?? null;
      return <CodeBlock language={language ?? ""} file={meta} code={text} />;
    }
    return <code className="rounded-md bg-muted px-1 py-0.5">{children}</code>;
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
  table: ({ children }) => <table className="w-full border-collapse text-[0.93em] [&_td]:border-b [&_td]:py-1 [&_th]:border-b [&_th]:py-1 [&_th]:text-left">{children}</table>,
};

/** An agent's reply: Markdown with GitHub tables and lists; raw HTML stays text. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-3 leading-relaxed", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
