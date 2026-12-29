import { useDeferredValue, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { IconBold, IconCode, IconH2, IconItalic, IconLink, IconList, IconListCheck, IconQuote } from "@tabler/icons-react";

export function MarkdownEditor({ body, change, locked }: { body: string; change(body: string): void; locked: boolean }) {
  const [mode, show] = useState("Split");
  const source = useRef<HTMLTextAreaElement>(null);
  const preview = useDeferredValue(body);
  function wrap(left: string, right = "", sample = "Text") {
    const field = source.current!;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const text = body.slice(start, end) || sample;
    field.focus();
    change(body.slice(0, start) + left + text + right + body.slice(end));
    requestAnimationFrame(() => field.setSelectionRange(start + left.length, start + left.length + text.length));
  }
  return <>
    <div className="studio-tools">
      {!locked && mode !== "Preview" && <>
        <button title="Heading" onClick={() => wrap("## ")}><IconH2 /></button>
        <button title="Bold" onClick={() => wrap("**", "**")}><IconBold /></button>
        <button title="Italic" onClick={() => wrap("_", "_")}><IconItalic /></button>
        <button title="List" onClick={() => wrap("- ")}><IconList /></button>
        <button title="Task" onClick={() => wrap("- [ ] ")}><IconListCheck /></button>
        <button title="Quote" onClick={() => wrap("> ")}><IconQuote /></button>
        <button title="Link" onClick={() => wrap("[", "](https://)")}><IconLink /></button>
        <button title="Code" onClick={() => wrap("`", "`", "code")}><IconCode /></button>
      </>}
      <div className="markdown-modes">
      {["Source", "Split", "Preview"].map(name =>
        <button key={name} onClick={() => show(name)} aria-pressed={mode === name}>{name}</button>)}
      </div>
    </div>
    <div className="markdown-area">
      {mode !== "Preview" && <textarea ref={source} aria-label="Markdown source" value={body} placeholder="# Start writing…"
        spellCheck={false} readOnly={locked} onChange={event => change(event.target.value)}
        onKeyDown={event => {
          if (locked || !(event.ctrlKey || event.metaKey)) return;
          const mark = ({ b: "**", i: "_", k: "[" } as Record<string, string>)[event.key.toLowerCase()];
          if (mark) {
            event.preventDefault();
            wrap(mark, mark === "[" ? "](https://)" : mark);
          }
        }} />}
      {mode !== "Source" && <article aria-label="Markdown preview" className="studio-prose">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
          img: ({ alt }) => <span>{alt}</span>,
          a: ({ href, children }) => href && /^(https?:|mailto:)/i.test(href)
            ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <span>{children}</span>,
        }}>{preview}</ReactMarkdown>
      </article>}
    </div>
  </>;
}
