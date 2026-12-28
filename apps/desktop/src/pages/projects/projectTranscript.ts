import type { ThreadItem } from "@/contracts/ThreadItem";
import type { ThreadView } from "@/contracts/ThreadView";

const marker = "[feedback-inline]";

// A streaming prefix is undecidable until more text arrives. As soon as
// it becomes prose or a Markdown link, show the full original stream.
export function pendingMarker(text: string) {
  return marker.startsWith(text.trim());
}

// Work on the display snapshot only. Earlier pages may be missing and
// receipts may be folded. Neither timestamps nor nearby tools identify a marker.
function visible(items: ThreadItem[]): ThreadItem[] {
  const result: ThreadItem[] = [];
  let changed = false;
  for (const item of items) {
    if (item.type === "agent") {
      const text = item.text.trim();
      if (!text || text === marker) {
        if (item.media.length || item.diffs.length) result.push({ ...item, text: "" });
        changed = true;
        continue;
      }
    }
    if (item.type === "turn" || item.type === "activity") {
      const children = item.type === "turn" ? item.items : item.steps;
      const kept = visible(children);
      if (kept !== children) {
        if (kept.length) result.push(item.type === "turn" ? { ...item, items: kept } : { ...item, steps: kept });
        changed = true;
        continue;
      }
    }
    result.push(item);
  }
  return changed ? result : items;
}

export function projectTranscript(view: ThreadView) {
  if (!view.meta.member?.chat) return view;
  const items = visible(view.items);
  return items === view.items ? view : { ...view, items };
}
