import { useEffect, useState, type ReactNode } from "react";
import type { Api } from "../api";
import { Working } from "./Working";
import { Markdown } from "@/components/markdown";
import type { ThreadView } from "../contracts/ThreadView";

/** Spec 69: what the agent is writing or thinking, before it is a message. */
export function LiveWords({ live }: { live: NonNullable<ThreadView["live"]> }) {
  if (live.thought) {
    const text = live.text.replace(/\s+/g, " ").trim();
    return <div className="truncate text-xs text-muted-foreground italic" data-kind="live-thought">{text.length > 160 ? `…${text.slice(-160)}` : text}</div>;
  }
  return (
    <div className="flex max-w-3xl flex-col gap-3 text-[0.9375rem]" data-kind="live">
      <Markdown text={live.text} live />
    </div>
  );
}

// Keep token updates local to the running turn. A new snapshot supersedes streamed words.
export function RunningTurn({ view, subscribe, children }: {
  view: ThreadView;
  subscribe?: Api["onThreadLive"];
  children: ReactNode;
}) {
  const [stream, setStream] = useState({ view, live: view.live });
  if (stream.view !== view) setStream({ view, live: view.live });
  const thread = view.meta.id;
  useEffect(() => subscribe?.(({ id, live }) => {
    if (id === thread) setStream(previous => ({ ...previous, live }));
  }, thread), [thread, subscribe]);
  // On a phone the last words can come later than the message they became.
  const last = view.items.at(-1);
  const live = stream.live && last?.type === "agent" && last.text.startsWith(stream.live.text) ? null : stream.live;
  return <>
    {live && <LiveWords live={live} />}
    <div className="flex items-center gap-1">
      <Working startedAt={view.turnStartedAt} now={live && !live.thought ? null : view.now} />
      {children}
    </div>
  </>;
}
