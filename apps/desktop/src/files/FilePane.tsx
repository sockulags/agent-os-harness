import { Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconChevronDown, IconX } from "@tabler/icons-react";

import { useAddons } from "@/addons/useAddons";
import type { Api } from "@/api";
import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import { cn, message } from "@/lib/utils";
import { lineStart, openBuffer, type FileBuffer, type FilesApi } from "./buffer";
import { ChangeBar, SendComments } from "./ChangeBar";
import { FilePicker } from "./FilePicker";
import { reference } from "./message";
import { findFile, inFolder } from "./paths";
import { useBuffer, useSession } from "./session";

export interface FilePaneProps {
  thread: string;
  folder: string;
  api: FilesApi;
  onThreadChanged?: Api["onThreadChanged"];
  changed(): Promise<string[]>;
  /** What to open, or null to pick a file. */
  target: { path: string; line?: number; shown?: string } | null;
  agents: string[];
  main: string;
  open(target: FilePaneProps["target"]): void;
  close(): void;
  send(text: string): Promise<boolean>;
  /** Puts a reference to the marked text in the message box. */
  attach(reference: string): void;
}

/** A file from the thread's folder, beside the conversation about it. */
export default function FilePane(props: FilePaneProps) {
  const { thread, folder, api, target, open, close, changed } = props;
  const [buffer, setBuffer] = useState<FileBuffer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { on } = useAddons();
  const opener = target && on.find((addon) => addon.opener?.opens(target.path))?.opener;
  const [note, setNote] = useState<{ path: string; say(close: () => void): ReactNode } | null>(null);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const path = opener ? undefined : target?.path;
  useEffect(() => {
    if (path === undefined) return;
    let here = true;
    const inside = inFolder(folder, path) ?? path;
    const load = async () => {
      try {
        return await openBuffer(thread, inside, api);
      } catch (reason) {
        const found = findFile(await api.list(thread), inside);
        if (!found || found === inside) throw reason;
        return openBuffer(thread, found, api);
      }
    };
    load().then((next) => { if (here) { setBuffer(next); setError(null); } }, (reason: unknown) => {
      if (here) { setBuffer(null); setError(message(reason)); }
    });
    return () => { here = false; };
  }, [path, folder, thread, api]);
  const shown = target && !opener ? buffer : null;
  const viewer = shown && on.find((addon) => addon.file?.shows(shown.path))?.file;
  const text = shown && <Editor key={shown.path} {...props} buffer={shown} line={target?.line} />;
  const name = shown?.path ?? target?.path;
  return (
    <aside aria-label="File" className="flex min-h-0 min-w-0 flex-col border-l border-foreground/8 bg-background @max-[56rem]:absolute @max-[56rem]:inset-0 @max-[56rem]:z-30 @min-[56rem]:w-[52%]">
      <header className="flex h-11 shrink-0 items-center gap-1 pr-2 pl-2 pointer-coarse:h-12">
        {name ? (
          <Button variant="ghost" size="sm" className="min-w-0 shrink justify-start gap-1.5 px-2 font-normal pointer-coarse:h-10" title={name} aria-label={`${name}, open another file`} onClick={() => open(null)}>
            <span className="truncate font-medium">{name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1)}</span>
            <IconChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          </Button>
        ) : <h3 className="px-2 text-sm font-medium">Files</h3>}
        {shown && <Saved buffer={shown} />}
        <span className="ml-auto" />
        <span ref={setTools} className="contents" />
        <Button variant="ghost" size="sm" className="size-7 shrink-0 p-0 text-muted-foreground pointer-coarse:size-10" aria-label="Close file" title="Close" onClick={close}><IconX className="size-4" /></Button>
      </header>
      {target && !opener && error && <ErrorText className="px-4 py-2">{error}</ErrorText>}
      {shown && note?.path === shown.path && note.say(() => setNote(null))}
      {!target ? <FilePicker list={() => api.list(thread)} changed={changed} pick={(path) => open({ path })} />
        : opener ? (
          <Suspense fallback={null}>
            <opener.Open key={target.path} thread={thread} path={target.path} shown={target.shown} api={api} done={(path, say) => { setNote(say ? { path, say } : null); open({ path }); }} />
          </Suspense>
        ) : viewer ? (
          <Suspense fallback={null}>
            <viewer.File key={shown.path} {...props} buffer={shown} line={target.line} tools={tools} text={text} />
          </Suspense>
        ) : text}
    </aside>
  );
}

function Saved({ buffer }: { buffer: FileBuffer }) {
  useBuffer(buffer);
  const calm = !buffer.unsaved && !buffer.state.readOnly;
  return <span role="status" className={cn("shrink-0 text-[13px] text-muted-foreground", calm && "max-[30rem]:sr-only")}>{buffer.unsaved ? buffer.error ? "Not saved" : "Saving…" : calm ? "Saved" : "Read only"}</span>;
}

function Editor(props: FilePaneProps & { buffer: FileBuffer; line?: number }) {
  const { buffer, line, attach } = props;
  const { problem, ready, box, begin, sendReady, settleAll } = useSession(buffer, props);
  const host = useRef<HTMLDivElement>(null);
  const blocks = buffer.changes;

  useLayoutEffect(() => {
    buffer.actions = {
      start: () => {
        const { from, to } = buffer.state.selection.main;
        if (from === to) return;
        buffer.dispatch({ selection: { anchor: to } });
        begin(from, to);
      },
      attach: () => attach(reference(buffer.path, buffer.state.doc, buffer.state.selection.main)),
    };
  });
  useLayoutEffect(() => buffer.show(host.current!), [buffer]);
  useEffect(() => {
    if (line === undefined) return;
    const at = lineStart(buffer, line);
    buffer.dispatch({ selection: { anchor: at } });
    buffer.reveal(at);
  }, [buffer, line]);

  const jump = (step: 1 | -1) => {
    const at = buffer.state.selection.main.head;
    const next = step === 1 ? blocks.find(({ fromB }) => fromB > at) ?? blocks[0] : blocks.filter(({ fromB }) => fromB < at).at(-1) ?? blocks.at(-1);
    if (!next) return;
    const to = Math.min(next.fromB, buffer.state.doc.length);
    buffer.dispatch({ selection: { anchor: to } });
    buffer.reveal(to);
  };
  return <>
    {problem && <ErrorText className="px-4 py-2">{problem}</ErrorText>}
    <ChangeBar count={blocks.length} jump={jump} settle={settleAll} />
    <div ref={host} className="min-h-0 flex-1 overflow-hidden" onKeyDown={(event) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void buffer.flush();
      }
    }} />
    {buffer.comments.map((comment) => {
      const node = buffer.nodes.get(comment.id);
      return node && createPortal(box(comment), node, comment.id);
    })}
    <SendComments count={ready.length} send={sendReady} />
  </>;
}
