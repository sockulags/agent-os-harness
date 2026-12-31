import { IconArrowForwardUp, IconChevronRight } from "@tabler/icons-react";

import type { Project } from "@/contracts/Project";
import type { ThreadRow } from "@/contracts/ThreadRow";
import type { ThreadView } from "@/contracts/ThreadView";

const line = "flex max-w-full items-center gap-1.5 py-0.5 text-left pointer-coarse:min-h-10";

/** Where work that the user mentioned here went, until they write again. The agent's tool calls keep the rest. */
export function HandedOver({ project, view, rows, onOpen }: { project: Project; view: ThreadView; rows: ThreadRow[]; onOpen(id: string): void }) {
  const asked = view.items.filter((item) => item.type === "user").at(-1)?.at ?? "";
  const handed = (project.handoffs ?? []).filter(({ from, at }) => from === view.meta.id && at >= asked);
  if (!handed.length) return null;
  return (
    <ul aria-label="Handed over" className="flex max-w-3xl flex-col text-xs text-muted-foreground" data-kind="handed">
      {handed.map(({ id, title, to }) => {
        const thread = rows.find(({ meta }) => meta.id === to);
        return (
          <li key={id}>
            {thread ? (
              <button type="button" className={`${line} hover:text-foreground`} aria-label={`Open ${thread.meta.title}`} onClick={() => onOpen(thread.meta.id)}>
                <IconArrowForwardUp className="size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 truncate">{title === thread.meta.title ? "Handed over to" : `“${title}” handed over to`} <span className="text-foreground">{thread.meta.title}</span></span>
                <IconChevronRight className="size-3.5 shrink-0" aria-hidden />
              </button>
            ) : (
              <p className={line}>
                <IconArrowForwardUp className="size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 truncate">{to ? `“${title}” was handed over` : `“${title}” handed over to the project’s chat`}</span>
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
