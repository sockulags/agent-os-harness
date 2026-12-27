import { IconChevronRight } from "@tabler/icons-react";
import { memo, type ReactNode } from "react";
import { Markdown } from "@/components/markdown";
import type { ThreadItem } from "@/contracts/ThreadItem";

/** Keep formatting light even in a collapsed turn with many reasoning updates. */
export const ReasoningText = memo(function ReasoningText({ text, live = false }: { text: string; live?: boolean }) {
  const heading = /^\*\*([^*\n]+)\*\*$/.exec(text.trim());
  return (
    <div data-kind={live ? "live-thought" : undefined} data-thread-entry={live ? undefined : "thought"}
      className="min-w-0 text-[13px] leading-5 wrap-anywhere text-muted-foreground [&_strong]:font-medium [&_strong]:text-foreground">
      {heading ? <strong>{heading[1]}</strong> : <Markdown text={text} live className="gap-1.5" />}
    </div>
  );
});

/** Keep command output in order, one disclosure per uninterrupted series of tools. */
export function ActivityItems({ items, render }: {
  items: ThreadItem[];
  render(item: ThreadItem, index: number): ReactNode;
}) {
  if (!items.some(item => item.type === "thought")) return items.map(render);
  const rows: ReactNode[] = [];
  for (let index = 0; index < items.length;) {
    const item = items[index]!;
    if (item.type !== "tool") {
      rows.push(render(item, index));
      index++;
      continue;
    }
    const start = index;
    let failures = 0;
    while (index < items.length) {
      const tool = items[index]!;
      if (tool.type !== "tool") break;
      if (tool.status === "failed") failures++;
      index++;
    }
    const count = index - start;
    rows.push(
      <details key={`tools-${start}`} className="group/tools text-xs text-muted-foreground">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-md py-0.5 hover:text-foreground [&::-webkit-details-marker]:hidden">
          <IconChevronRight aria-hidden className="size-3 group-open/tools:rotate-90" />
          {count} tool {count === 1 ? "call" : "calls"}
          {failures > 0 && <span className="ml-1 text-destructive">{failures} failed</span>}
        </summary>
        <div className="mt-1 flex flex-col gap-1.5 pl-4">
          {items.slice(start, index).map((tool, i) => render(tool, start + i))}
        </div>
      </details>
    );
  }
  return rows;
}
