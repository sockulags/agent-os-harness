import { IconArrowBackUp, IconCheck, IconX } from "@tabler/icons-react";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type TouchEvent } from "react";
import type { ProjectReply } from "@/contracts/ProjectReply";
import type { ThreadItem } from "@/contracts/ThreadItem";
import { useWhole } from "../earlierHistory";
import { readKey } from "./FeedbackJump";
import { read, write } from "../localDraft";
import type { AnswerSource } from "./answerHistory";
import type { MediaFile } from '@/contracts/MediaFile';
import { feedbackHistory, unpack } from "./feedback";

type Selection = ProjectReply & { choices: string[] };
export type Feedback = ReturnType<typeof feedbackHistory> & {
  revision: number;
  mark(id: string, at: string, latest: string): void;
  reply(text: string, at: string, id?: string): void;
};
export const FeedbackContext = createContext<Feedback | null>(null);

function saved(key: string) {
  try {
    const value: Selection = JSON.parse(read(key));
    if (typeof value?.quote === "string" && Array.isArray(value.choices) && value.choices.every(x => typeof x === "string")
      && (value.thread === null || typeof value.thread === "string")) return value;
  } catch { /* No draft. */ }
  return null;
}

export function useFeedback(chat: string, source: AnswerSource | undefined, items: ThreadItem[], focus: () => void) {
  // Receipts and matching replies can span different pages after reconnect.
  useWhole(items, !!source);
  const [revision, refresh] = useState(0);
  const key = "feedback:" + chat;
  const [state, set] = useState(() => ({ key, value: saved(key) }));
  if (key !== state.key) set({ key, value: saved(key) });
  const selected = source && state.key === key ? state.value : null;
  const history = useMemo(() => source && feedbackHistory(chat, source.members, items), [chat, source, items]);
  const choose = useCallback((value: Selection | null) => {
    set({ key, value });
    write(key, value ? JSON.stringify(value) : "");
  }, [key]);
  const clear = useCallback(() => { if (source) choose(null); }, [source, choose]);
  const value = useMemo<Feedback | null>(() => history ? {
    ...history, revision,
    mark(id, at, latest) {
      const key = readKey(id, at);
      if (read(key) === latest) return;
      write(key, latest);
      refresh(n => n + 1);
    },
    reply(text, at, id) {
      const choices = id ? [id] : history.sources.get(at) ?? [];
      choose({ ...(id && history.parents.has(at + ':' + id) && { parent: at }), thread: choices.length === 1 ? choices[0]! : null, quote: Array.from(text.trim()).slice(0, 400).join(""), choices });
      focus();
    },
  } : null, [history, choose, focus, revision]);
  const needsChoice = selected && selected.choices.length > 1 && !selected.thread;
  const banner = selected && <div className="flex items-center gap-2 border-l-2 border-teal-600 px-2 text-xs">
    <div className="min-w-0 flex-1">
      <strong className="block truncate font-medium">{selected.thread ? history?.names.get(selected.thread) ?? "Original thread" : needsChoice ? "Choose a thread" : "Reply"}</strong>
      <p className="truncate text-muted-foreground">{selected.quote}</p>
      {selected.choices.length > 1 && <div className="flex flex-wrap gap-1">{selected.choices.map(id =>
        <button key={id} type="button" aria-pressed={selected.thread === id} className="max-w-full truncate rounded-lg bg-muted px-2 py-2 aria-pressed:bg-primary/20" onClick={() => { choose({ ...selected, thread: id }); focus(); }}>{history?.names.get(id) ?? id}</button>)}</div>}
    </div>
    <button type="button" className="grid size-9 place-items-center rounded-lg hover:bg-muted" aria-label="Cancel reply" onClick={() => { choose(null); focus(); }}><IconX className="size-4" /></button>
  </div>;
  return { value, banner, needsChoice, reply: selected && { thread: selected.thread, quote: selected.quote, ...(selected.parent && { parent: selected.parent }) },
    retry(raw: string, files: MediaFile[], send: (text: string, files: MediaFile[], other?: boolean, at?: number, reply?: ProjectReply) => unknown) {
      const body = source && unpack(raw);
      return body?.reply ? send(body.text, files, false, undefined, body.reply) : send(body?.text ?? raw, files);
    },
    clear, restore: () => { if (!read(key)) choose(selected); } };
}

export function ReplyButton({ text, at, id }: { text: string; at: string; id?: string }) {
  const feedback = useContext(FeedbackContext);
  if (!feedback || !text || (id && !feedback.names.has(id))) return null;
  return <button type="button" title="Reply" aria-label="Reply" className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground pointer-coarse:size-9"
    onClick={() => feedback.reply(text, at, id)}><IconArrowBackUp className="size-4" /></button>;
}

export function useSwipe() {
  const feedback = useContext(FeedbackContext);
  const start = useRef<{ x: number; y: number } | null>(null);
  return (text: string, at: string, id?: string) => !feedback || !text || (id && !feedback.names.has(id)) ? {} : {
    onTouchStart(event: TouchEvent) {
      event.stopPropagation();
      const touch = event.touches[0];
      start.current = touch && event.touches.length === 1 && !(event.target as Element).closest("a,pre,input,textarea,summary,[role=slider]")
        ? { x: touch.clientX, y: touch.clientY } : null;
    },
    onTouchCancel() { start.current = null; },
    onTouchEnd(event: TouchEvent) {
      event.stopPropagation();
      const from = start.current;
      start.current = null;
      const to = event.changedTouches[0];
      if (from && to && to.clientX - from.x > 62 && Math.abs(to.clientY - from.y) < 30 && !window.getSelection()?.toString()) {
        feedback.reply(text, at, id);
      }
    },
  };
}

export function Receipt({ at }: { at: string }) {
  const feedback = useContext(FeedbackContext);
  const delivery = feedback?.deliveries.get(at);
  const swipe = useSwipe();
  if (!delivery) return null;
  const { title, updates, id } = delivery;
  const latest = updates.filter(update => !update.mine).at(-1)?.at;
  const unread = latest && read(readKey(id, at)) !== latest;
  const label = <span className="inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
    <IconCheck className="size-3.5 shrink-0 text-teal-600" /><span className="truncate">{title}</span>
    {delivery.status && <span className="shrink-0">· {delivery.status === "running" ? "Working" : delivery.status}</span>}
    {latest && <span className="shrink-0">· {updates.length} {updates.length === 1 ? "reply" : "replies"}</span>}
    {unread && <span aria-label="New replies" className="size-1.5 shrink-0 rounded-full bg-teal-600" />}
  </span>;
  if (!latest) return <div data-feedback-at={at} role="status" className="flex max-w-full">{label}</div>;
  return <details className="max-w-full text-sm" onToggle={event => {
    if (event.currentTarget.open) feedback?.mark(id, at, latest);
  }}>
    <summary data-feedback-at={at} className="flex cursor-pointer items-center justify-end py-1 [&::-webkit-details-marker]:hidden">{label}</summary>
    {updates.map(update => update.mine
      ? <p key={update.at} className="mt-2 ml-auto w-fit max-w-full rounded-xl bg-primary/15 px-3 py-1.5 whitespace-pre-wrap wrap-anywhere">{update.words}</p>
      : <div key={update.at} data-update-at={update.at} className="mt-2 border-l-2 border-teal-600/40 pl-3" {...swipe(update.words, update.at, id)}>
      <p className="whitespace-pre-wrap wrap-anywhere">{update.words}</p>
      <ReplyButton text={update.words} at={update.at} id={id} />
    </div>)}
  </details>;
}
