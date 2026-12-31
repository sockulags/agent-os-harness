import { IconChevronRight } from "@tabler/icons-react";
import { useContext } from "react";

import { FeedbackContext, ReplyButton, useSwipe } from "./ProjectFeedback";
import { newsThreads, OpenThread, readNews } from "./news";

/** What the project's chat asked of this thread. It stands where a message does, but not in the user's own colour. */
export function ChatMessage({ text, at }: { text: string; at: string }) {
  return (
    <div className="flex max-w-[80%] flex-col items-end gap-1 self-end" data-kind="chat" data-thread-entry="user" data-thread-at={at}>
      <span className="text-xs text-muted-foreground">From the project’s chat</span>
      <div className="rounded-2xl rounded-br-md bg-muted px-4 py-2.5 text-[0.9375rem] leading-relaxed whitespace-pre-wrap wrap-anywhere">{text}</div>
    </div>
  );
}

/** What Harness told the chat, about its threads or from a schedule. The agent's answer below says what matters. */
export function NewsItem({ text, at }: { text: string; at?: string }) {
  const open = useContext(OpenThread);
  const feedback = useContext(FeedbackContext);
  const swipe = useSwipe();
  const all = newsThreads(text);
  const threads = all.filter(row => !feedback?.hidden.has(at + ":" + row.id));
  if (all.length && !threads.length) return null;
  if (threads.length) return (
    <ul className="flex max-w-3xl flex-col text-xs text-muted-foreground" data-kind="news" data-thread-entry="tool" data-thread-at={at} aria-label="News from the threads">
      {threads.filter(({ state }) => state !== "waits for you").map(({ id, title, state, words, handoff }) => (
        <li key={id + (handoff ?? "")} className="flex items-center" {...swipe(words || title, at ?? "", id)}>
          <button type="button" disabled={!open} title={words || undefined} className="group/news flex max-w-full items-center gap-1 py-0.5 text-left enabled:hover:text-foreground pointer-coarse:min-h-10" onClick={() => open?.(id)}>
            <span className="min-w-0 truncate">{title}</span><span className="shrink-0">· {state}</span>
            <IconChevronRight className="size-3.5 shrink-0" aria-hidden />
          </button>
          <ReplyButton text={words || title} at={at ?? ""} id={id} />
        </li>
      ))}
    </ul>
  );
  const { from, body } = readNews(text);
  return (
    <details className="group max-w-3xl text-xs text-muted-foreground" data-kind="news" data-thread-entry="tool" data-thread-at={at}>
      <summary className="flex cursor-pointer list-none items-center gap-1.5 hover:text-foreground [&::-webkit-details-marker]:hidden">
        <IconChevronRight className="size-3.5 shrink-0 transition-transform group-open:rotate-90" />
        <span className="truncate">{from}</span>
      </summary>
      <div className="mt-1.5 ml-1.5 border-l border-foreground/10 pl-3.5 whitespace-pre-wrap wrap-anywhere">{body}</div>
    </details>
  );
}
