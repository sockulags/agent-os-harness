import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { IconArrowDown, IconArrowUp, IconChevronDown, IconX } from "@tabler/icons-react";

import type { Api } from "@/api";
import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import { refreshQueue } from "@/threadRefresh";
import { message } from "@/lib/utils";
import { flushFiles, openBuffer, type FileBuffer, type FilesApi } from "./buffer";
import type { FileComment } from "./comments";
import { CommentBox } from "./CommentBox";
import { keepAll, undoAll } from "./editor";
import { FilePicker } from "./FilePicker";
import { commentMessage, reference } from "./message";
import { findFile, inFolder } from "./paths";

export interface FilePaneProps {
  thread: string;
  folder: string;
  api: FilesApi;
  onThreadChanged?: Api["onThreadChanged"];
  changed(): Promise<string[]>;
  /** What to open, or null to pick a file. */
  target: { path: string; line?: number } | null;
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
  const path = target?.path;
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
  const shown = target ? buffer : null;
  const name = shown?.path ?? path;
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
        <Button variant="ghost" size="sm" className="ml-auto size-7 shrink-0 p-0 text-muted-foreground pointer-coarse:size-10" aria-label="Close file" title="Close" onClick={close}><IconX className="size-4" /></Button>
      </header>
      {target && error && <ErrorText className="px-4 py-2">{error}</ErrorText>}
      {!target ? <FilePicker list={() => api.list(thread)} changed={changed} pick={(path) => open({ path })} />
        : shown && <Editor key={shown.path} {...props} buffer={shown} line={target.line} />}
    </aside>
  );
}

const useBuffer = (buffer: FileBuffer) => useSyncExternalStore(buffer.subscribe, () => buffer.version);

function Saved({ buffer }: { buffer: FileBuffer }) {
  useBuffer(buffer);
  return <span role="status" className="shrink-0 text-[13px] text-muted-foreground">{buffer.unsaved ? buffer.error ? "Not saved" : "Saving…" : buffer.state.readOnly ? "Read only" : "Saved"}</span>;
}

function Editor({ buffer, line, thread, agents, main, onThreadChanged, send, attach }: FilePaneProps & { buffer: FileBuffer; line?: number }) {
  useBuffer(buffer);
  const host = useRef<HTMLDivElement>(null);
  const [fresh, setFresh] = useState<string>();
  const [problem, setProblem] = useState<string | null>(null);
  const ready = buffer.comments.filter((comment) => comment.state === "ready");
  const blocks = buffer.changes;

  const start = useCallback(() => {
    const { from, to } = buffer.state.selection.main;
    if (from === to) return;
    const id = crypto.randomUUID();
    setFresh(id);
    buffer.dispatch({
      selection: { anchor: to },
    });
    buffer.comment((list) => [...list, { id, from, to, text: "", state: "draft" }]);
  }, [buffer]);
  useLayoutEffect(() => {
    buffer.actions = { start, attach: () => attach(reference(buffer.path, buffer.state.doc, buffer.state.selection.main)) };
  }, [buffer, start, attach]);
  useLayoutEffect(() => buffer.show(host.current!), [buffer]);
  useEffect(() => {
    if (line === undefined) return;
    const { doc } = buffer.state;
    const at = doc.line(Math.max(1, Math.min(line, doc.lines))).from;
    buffer.dispatch({ selection: { anchor: at } });
    buffer.reveal(at);
  }, [buffer, line]);

  useEffect(() => {
    const refresh = refreshQueue(() => buffer.reload(), () => undefined, () => undefined);
    const stop = onThreadChanged?.((id) => { if (id === thread) refresh(); });
    const leave = () => void buffer.flush();
    window.addEventListener("focus", refresh);
    window.addEventListener("blur", leave);
    window.addEventListener("pagehide", leave);
    return () => {
      stop?.();
      refresh.cancel();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("blur", leave);
      window.removeEventListener("pagehide", leave);
    };
  }, [buffer, thread, onThreadChanged]);

  const mark = (ids: Set<string>, state: FileComment["state"]) => buffer.comment((list) => list.map((comment) => ids.has(comment.id) ? { ...comment, state } : comment));
  const submit = async (list: FileComment[]) => {
    const ids = new Set(list.map(({ id }) => id));
    setProblem(null);
    mark(ids, "sent");
    try {
      if (!await buffer.flush()) throw new Error("The file could not be saved, so nothing was sent.");
      await flushFiles(thread);
      const sent = buffer.comments.filter(({ id }) => ids.has(id));
      if (!await send(commentMessage(buffer.path, buffer.state.doc, sent, agents, main))) throw new Error("The comment was not sent.");
    } catch (reason) {
      mark(ids, "ready");
      setProblem(message(reason));
    }
  };
  const jump = (step: 1 | -1) => {
    const at = buffer.state.selection.main.head;
    const next = step === 1 ? blocks.find(({ fromB }) => fromB > at) ?? blocks[0] : blocks.filter(({ fromB }) => fromB < at).at(-1) ?? blocks.at(-1);
    if (!next) return;
    const to = Math.min(next.fromB, buffer.state.doc.length);
    buffer.dispatch({ selection: { anchor: to } });
    buffer.reveal(to);
  };
  const act = (run: typeof keepAll) => {
    if (buffer.view) run(buffer.view);
    buffer.comment((list) => list.filter(({ state }) => state !== "sent"));
  };
  const small = "pointer-coarse:h-10";
  const shown = problem ?? buffer.error;
  return <>
    {shown && <ErrorText className="px-4 py-2">{shown}</ErrorText>}
    {blocks.length > 0 && (
      <div role="group" aria-label="Changes in the file" className="flex shrink-0 items-center gap-1 border-y border-foreground/8 py-1 pr-2 pl-4 text-[13px]">
        <span className="mr-1">{blocks.length === 1 ? "1 change" : `${blocks.length} changes`}</span>
        <Button size="xs" variant="ghost" className="pointer-coarse:size-10" aria-label="Previous change" title="Previous change" onClick={() => jump(-1)}><IconArrowUp /></Button>
        <Button size="xs" variant="ghost" className="pointer-coarse:size-10" aria-label="Next change" title="Next change" onClick={() => jump(1)}><IconArrowDown /></Button>
        <Button size="xs" variant="ghost" className={`ml-auto ${small}`} onClick={() => act(undoAll)}>Undo all</Button>
        <Button size="xs" className={small} onClick={() => act(keepAll)}>Keep all</Button>
      </div>
    )}
    <div ref={host} className="min-h-0 flex-1 overflow-hidden" onKeyDown={(event) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void buffer.flush();
      }
    }} />
    {buffer.comments.map((comment) => {
      const node = buffer.nodes.get(comment.id);
      const change = (next: Partial<FileComment>) => buffer.comment((list) => list.map((one) => one.id === comment.id ? { ...one, ...next } : one));
      return node && createPortal(
        <CommentBox comment={comment} several={ready.length > 0} fresh={fresh === comment.id}
          write={(text) => change({ text })} send={() => { void submit([...ready, comment]); buffer.view?.focus(); }}
          keep={() => { change({ state: "ready" }); buffer.view?.focus(); }}
          edit={() => { setFresh(comment.id); change({ state: "draft" }); }}
          remove={() => { buffer.comment((list) => list.filter(({ id }) => id !== comment.id)); buffer.view?.focus(); }} />,
        node, comment.id);
    })}
    {ready.length > 0 && (
      <footer className="flex shrink-0 items-center justify-end border-t border-foreground/8 px-3 py-2">
        <Button size="sm" className={small} onClick={() => void submit(ready)}>{ready.length === 1 ? "Send 1 comment" : `Send ${ready.length} comments`}</Button>
      </footer>
    )}
  </>;
}
