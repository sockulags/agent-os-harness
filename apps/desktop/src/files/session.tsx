import { useEffect, useState, useSyncExternalStore } from "react";

import { refreshQueue } from "@/threadRefresh";
import { message } from "@/lib/utils";
import { flushFiles, type FileBuffer } from "./buffer";
import { CommentBox } from "./CommentBox";
import type { FileComment } from "./comments";
import { accept, revert } from "./editor";
import type { FilePaneProps } from "./FilePane";
import { commentMessage, type About } from "./message";

type Chunks = FileBuffer["changes"];

export const useBuffer = (buffer: FileBuffer) => useSyncExternalStore(buffer.subscribe, () => buffer.version);

/** What every open file does, however it shows: follows the disk, takes comments and settles changes. */
export function useSession(buffer: FileBuffer, { thread, agents, main, onThreadChanged, send }: FilePaneProps, about?: About) {
  useBuffer(buffer);
  const [fresh, setFresh] = useState<string>();
  const [problem, setProblem] = useState<string | null>(null);
  const ready = buffer.comments.filter((comment) => comment.state === "ready");

  useEffect(() => {
    const refresh = refreshQueue(() => buffer.reload(), () => undefined, () => undefined);
    const stop = onThreadChanged?.((id) => { if (id === thread) refresh(); });
    // The file may have changed between the first read and now.
    refresh();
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
      if (!await send(commentMessage(buffer.path, buffer.state.doc, sent, agents, main, about))) throw new Error("The comment was not sent.");
    } catch (reason) {
      mark(ids, "ready");
      setProblem(message(reason));
    }
  };
  const box = (comment: FileComment) => {
    const change = (next: Partial<FileComment>) => buffer.comment((list) => list.map((one) => one.id === comment.id ? { ...one, ...next } : one));
    const back = () => buffer.view?.focus();
    return (
      <CommentBox comment={comment} several={ready.length > 0} fresh={fresh === comment.id}
        write={(text) => change({ text })} send={() => { void submit([...ready, comment]); back(); }}
        keep={() => { change({ state: "ready" }); back(); }}
        edit={() => { setFresh(comment.id); change({ state: "draft" }); }}
        remove={() => { buffer.comment((list) => list.filter(({ id }) => id !== comment.id)); back(); }} />
    );
  };
  return {
    problem: problem ?? buffer.error, ready, box,
    sendReady: () => void submit(ready),
    begin(from: number, to: number) {
      const id = crypto.randomUUID();
      setFresh(id);
      buffer.comment((list) => [...list, { id, from, to, text: "", state: "draft" }]);
    },
    settle(keep: boolean, chunks: Chunks) { buffer.dispatch((keep ? accept : revert)(buffer.state, chunks)); },
    settleAll(keep: boolean) {
      buffer.dispatch((keep ? accept : revert)(buffer.state, buffer.changes));
      buffer.comment((list) => list.filter(({ state }) => state !== "sent"));
    },
  };
}
