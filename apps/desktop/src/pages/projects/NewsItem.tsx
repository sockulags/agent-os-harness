import { IconChevronRight } from "@tabler/icons-react";

import { readNews } from "./news";

/** What Harness told the chat about its threads. The agent's answer below says what matters. */
export function NewsItem({ text, at }: { text: string; at?: string }) {
  const { titles, body } = readNews(text);
  return (
    <details className="group max-w-3xl text-xs text-muted-foreground" data-kind="news" data-thread-entry="tool" data-thread-at={at}>
      <summary className="flex cursor-pointer list-none items-center gap-1.5 hover:text-foreground [&::-webkit-details-marker]:hidden">
        <IconChevronRight className="size-3.5 shrink-0 transition-transform group-open:rotate-90" />
        <span className="truncate">News from {titles.length ? titles.join(", ") : "the threads"}</span>
      </summary>
      <div className="mt-1.5 ml-1.5 border-l border-foreground/10 pl-3.5 whitespace-pre-wrap wrap-anywhere">{body}</div>
    </details>
  );
}
