import { IconArrowUpRight } from "@tabler/icons-react";
import { useEffect, useState, type RefObject } from "react";
import type { Feedback } from "./ProjectFeedback";
import { read } from "../localDraft";

export const readKey = (id: string, at: string) => "feedback-read:" + id + ":" + at;

function receipt(box: HTMLElement | null, at: string) {
  return Array.from(box?.querySelectorAll<HTMLElement>("[data-feedback-at]") ?? [])
    .find(el => el.dataset.feedbackAt === at);
}

// Only the composer shortcut follows the viewport. The message and replies
// stay in the original history row even when that page is not mounted.
export function FeedbackJump({ feedback, viewport, drawn, reach, navigate }: {
  feedback: Feedback;
  viewport: RefObject<HTMLElement | null>;
  drawn: string;
  reach(index: number): void;
  navigate(): void;
}) {
  const [visible, setVisible] = useState<Set<string>>(new Set());
  const candidates = [];
  for (const [at, delivery] of feedback.deliveries) {
    if (feedback.nested.has(at)) continue;
    const latest = delivery.updates.filter(update => !update.mine).at(-1)?.at;
    const unread = latest && read(readKey(delivery.id, at)) !== latest;
    if (unread || delivery.status) candidates.push({ at, delivery, latest, unread });
  }
  const watched = candidates.map(({ at, latest }) => at + '/' + (latest ?? '')).join(',');
  useEffect(() => {
    const box = viewport.current;
    if (!box || !watched || typeof IntersectionObserver === "undefined") return;
    const present = new Set<string>();
    const observer = new IntersectionObserver(entries => {
      setVisible(previous => {
        const next = new Set(previous);
        for (const entry of entries) {
          const at = (entry.target as HTMLElement).dataset.feedbackAt!;
          if (entry.isIntersecting) next.add(at);
          else next.delete(at);
        }
        return next;
      });
    }, { root: box });
    for (const row of box.querySelectorAll<HTMLElement>("[data-feedback-at]")) {
      present.add(row.dataset.feedbackAt!);
      observer.observe(row);
    }
    setVisible(previous => new Set([...previous].filter(at => present.has(at))));
    return () => observer.disconnect();
  }, [viewport, watched, drawn]);

  const away = candidates.filter(entry => !visible.has(entry.at));
  const next = away.find(entry => entry.unread) ?? away.at(-1);
  if (!next) return null;
  const { delivery, at, unread, latest } = next;
  const jump = () => {
    navigate();
    reach(delivery.index);
    const anchor = receipt(viewport.current, at);
    if (!anchor) return;
    const details = anchor.closest("details");
    if (details && unread) details.open = true;
    const target = unread && details
      ? Array.from(details.querySelectorAll<HTMLElement>("[data-update-at]")).find(el => el.dataset.updateAt === latest)
      : null;
    const destination = target ?? anchor;
    const long = destination.clientHeight > (viewport.current?.clientHeight ?? 0);
    destination.scrollIntoView?.({ block: long ? "start" : "center" });
    if (unread && latest) feedback.mark(delivery.id, at, latest);
  };
  return <div className="mx-auto flex max-w-full py-1">
    <button type="button" onClick={jump}
      className="pointer-events-auto flex min-w-0 items-center gap-1.5 rounded-full bg-popover px-3 py-1.5 text-xs shadow-md ring-1 ring-foreground/10 pointer-coarse:min-h-9">
      <span className="size-1.5 shrink-0 rounded-full bg-teal-600" />
      <span className="truncate">{unread ? "New reply" : delivery.status === "running" ? "Working" : delivery.status} · {delivery.title}</span>
      {away.length > 1 && <span>+{away.length - 1}</span>}
      <IconArrowUpRight className="size-3.5 shrink-0" />
    </button>
  </div>;
}
