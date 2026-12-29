import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconChevronDown, IconX } from "@tabler/icons-react";

import type { Api } from "@/api";
import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import { cn, message } from "@/lib/utils";
import { useExport } from "@/slides/ExportMenu";
import { lineStart, openBuffer, type FileBuffer, type FilesApi } from "./buffer";
import { ChangeBar, SendComments } from "./ChangeBar";
import { FilePicker } from "./FilePicker";
import { reference } from "./message";
import { MissedNote, type Missed } from "@/slides/MissedNote";
import { findFile, inFolder, isPowerPoint, isSlides } from "./paths";
import { useBuffer, useSession } from "./session";

const SlidesView = lazy(() => import("@/slides/SlidesView"));
const ImportSlides = lazy(() => import("@/slides/ImportSlides"));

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
  const powerPoint = target && isPowerPoint(target.path) ? target.path : null;
  const [missed, setMissed] = useState<Missed | null>(null);
  const path = powerPoint ? undefined : target?.path;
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
  const shown = target && !powerPoint ? buffer : null;
  const [source, setSource] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const slides = shown && isSlides(shown.path);
  const exported = useExport({ buffer: slides ? shown : null, thread, folder, api });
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
        {slides && !source && <Button size="xs" variant="secondary" className="shrink-0 pointer-coarse:h-10" onClick={() => setPresenting(true)}>Present</Button>}
        {slides && exported.menu}
        {slides && <Button size="xs" variant="ghost" className="shrink-0 text-muted-foreground pointer-coarse:h-10" onClick={() => setSource(!source)}>{source ? "Slides" : "HTML"}</Button>}
        <Button variant="ghost" size="sm" className="size-7 shrink-0 p-0 text-muted-foreground pointer-coarse:size-10" aria-label="Close file" title="Close" onClick={close}><IconX className="size-4" /></Button>
      </header>
      {exported.result}
      {target && !powerPoint && error && <ErrorText className="px-4 py-2">{error}</ErrorText>}
      {shown && missed?.path === shown.path && <MissedNote list={missed.list} close={() => setMissed(null)} />}
      {!target ? <FilePicker list={() => api.list(thread)} changed={changed} pick={(path) => open({ path })} />
        : powerPoint ? (
          <Suspense fallback={null}>
            <ImportSlides key={powerPoint} thread={thread} path={powerPoint} shown={target?.shown} api={api} done={(path, missed) => { setMissed({ path, list: missed }); setSource(false); open({ path }); }} />
          </Suspense>
        ) : slides && !source ? (
          <Suspense fallback={null}>
            <SlidesView key={shown.path} {...props} buffer={shown} line={target.line} presenting={presenting} stop={() => setPresenting(false)} />
          </Suspense>
        ) : shown && <Editor key={shown.path} {...props} buffer={shown} line={target.line} />}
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
