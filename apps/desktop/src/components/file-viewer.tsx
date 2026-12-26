import { touch } from "@/lib/touch";
import { plain } from "@/lib/plain";
import { message } from "@/lib/utils";
import { IconAlertCircle, IconFolderOpen } from "@tabler/icons-react";
import { useContext, useEffect, useMemo, useState } from "react";

import { Button } from "./ui/button";
import { FloatingWindow } from "./floating-window";
import { CodeBlock } from "./code-block";
import { DataTable } from "./data-table";
import { parseDelimited } from "./delimited";
import { Markdown } from "./markdown";
import type { MediaActions } from "./media";
import { RenderContext, RenderFrame } from "./render-frame";

const languages = new Map(Object.entries({
  txt: "text", log: "log", ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx",
  mjs: "javascript", cjs: "javascript", json: "json", jsonc: "jsonc", yaml: "yaml",
  yml: "yaml", toml: "toml", xml: "xml", css: "css", scss: "scss", rs: "rust",
  py: "python", java: "java", c: "c", h: "c", cpp: "cpp", hpp: "cpp", cs: "csharp",
  go: "go", rb: "ruby", php: "php", sql: "sql", sh: "shellscript", ps1: "powershell",
}));

export function previewKind(path: string) {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  if (!ext) return null;
  switch (ext) {
    case "pdf": case "csv": case "tsv": return ext;
    case "md": case "markdown": return "markdown";
    case "html": case "htm": return "html";
    case "mp3": case "wav": case "m4a": case "ogg": return "audio";
    default: return languages.has(ext) ? "code" : null;
  }
}

interface Props {
  path: string;
  name: string;
  kind: NonNullable<ReturnType<typeof previewKind>>;
  media: MediaActions;
  onClose(): void;
}

function TablePreview({ text, separator, limit }: { text: string; separator: "," | "\t"; limit: number }) {
  const table = useMemo(() => {
    try {
      return parseDelimited(text, separator, limit);
    } catch (error) {
      return message(error);
    }
  }, [text, separator, limit]);
  if (typeof table === "string") return <p role="alert">{table}</p>;
  return (
    <div className="space-y-3">
      <p className="text-sm tabular-nums text-muted-foreground">{table.rows.length} of {table.total} rows</p>
      {table.headers.length > 0 && <DataTable headers={table.headers} rows={table.rows} sortable />}
    </div>
  );
}

function Contents({ path, name, kind, media, onClose }: Props) {
  const { thread } = useContext(RenderContext);
  const url = media.src(path);
  const [data, setData] = useState<string>();
  const [error, setError] = useState<string>();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (kind === "pdf" || kind === "audio") return;
    const controller = new AbortController();
    const { signal } = controller;
    const read = async () => {
      if (kind === "html") return media.previewHtml(thread, path);
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error("Cannot read this file (" + response.status + ")");
      return response.text();
    };
    void read().then(
      (value) => { if (!signal.aborted) setData(value); },
      (failure: unknown) => { if (!signal.aborted) setError(message(failure)); },
    );
    return () => controller.abort();
  }, [kind, path, thread, media, url, tries]);

  if (kind === "pdf") return <iframe className="size-full border-0" title={name} src={url} />;
  if (kind === "audio") return <div className="grid h-full place-items-center"><audio controls src={url} aria-label={name} className="w-full max-w-xl" /></div>;
  if (error) return (
    <div role="alert" className="flex flex-col items-start gap-3 p-6 text-sm">
      <p className="flex gap-2"><IconAlertCircle className="mt-px size-4.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden />{plain(error)}</p>
      <Button size="sm" variant="outline" onClick={() => { setError(undefined); setTries(tries + 1); }}>Try again</Button>
    </div>
  );
  if (data === undefined) return <p role="status" className="p-6 text-muted-foreground">Loading…</p>;
  if (kind === "html") return <RenderFrame id={data} title={name} full onClose={onClose} />;
  return (
    <div className="p-5">
      {kind === "csv" || kind === "tsv"
        ? <TablePreview text={data} separator={kind === "csv" ? "," : "\t"} limit={media.tableRows} />
        : kind === "markdown"
          ? <Markdown text={data} className="mx-auto max-w-3xl" />
          : <CodeBlock code={data} language={languages.get(name.split(".").pop()!.toLowerCase()) ?? "text"} file={name} />}
    </div>
  );
}

export function FileViewer(props: Props) {
  const { path, name, media, onClose } = props;
  useEffect(() => {
    const trigger = document.activeElement;
    return () => { if (trigger instanceof HTMLElement) trigger.focus(); };
  }, []);
  return (
    <FloatingWindow
      label={name}
      onClose={onClose}
      title={<span title={path}>{name}</span>}
      actions={!touch() && <button type="button" onClick={() => media.reveal(path)}><IconFolderOpen className="size-4" /> <span className="max-sm:sr-only">Show in folder</span></button>}
      bodyClassName="overflow-auto"
    >
      <Contents key={path} {...props} />
    </FloatingWindow>
  );
}
