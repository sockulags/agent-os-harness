import { Markdown } from "@/components/markdown";
import type { ThreadView } from "../contracts/ThreadView";

/** Spec 69: what the agent is writing or thinking, before it is a message. */
export function LiveWords({ live }: { live: NonNullable<ThreadView["live"]> }) {
  if (live.thought) {
    const text = live.text.replace(/\s+/g, " ").trim();
    return <div className="truncate text-xs text-muted-foreground italic" data-kind="live-thought">{text.length > 160 ? `…${text.slice(-160)}` : text}</div>;
  }
  return (
    <div className="flex max-w-3xl flex-col gap-3 text-[15px]" data-kind="live">
      <Markdown text={live.text} />
    </div>
  );
}
