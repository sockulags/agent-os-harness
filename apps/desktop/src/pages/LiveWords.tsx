import { pendingMarker } from "./projects/projectTranscript";
import { ReasoningText } from "./ReasoningText";
import { useEffect, useState } from "react";
import type { Api } from "../api";
import { GoesOn, Working } from "./Working";
import { Markdown } from "@/components/markdown";
import type { ThreadView } from "../contracts/ThreadView";
import { goesOn } from "./runStatus";
import { waitingCards } from "./waiting";

/** A table is not one until its second line is there, and before that it reads as stray bars. */
export function settled(text: string) {
  const at = text.lastIndexOf("\n\n") + 1;
  const tail = text.slice(at).trimStart();
  return tail.startsWith("|") && tail.split("\n").length < 3 ? text.slice(0, at).trimEnd() : text;
}

/** Spec 69: what the agent is writing or thinking, before it is a message. */
export function LiveWords({ live }: { live: NonNullable<ThreadView["live"]> }) {
  if (live.thought) {
    const paragraph = live.text.trim().split(/\n\s*\n/).at(-1) ?? "";
    return <ReasoningText text={paragraph.length > 240 ? `…${paragraph.slice(-240)}` : paragraph} live />;
  }
  return (
    <div className="live-words flex max-w-3xl flex-col gap-3 text-[0.9375rem]" data-kind="live">
      <Markdown text={settled(live.text)} live />
    </div>
  );
}

// Keep token updates local to the running turn. A new snapshot supersedes streamed words.
export function RunningTurn({ view, subscribe }: {
  view: ThreadView;
  subscribe?: Api["onThreadLive"];
}) {
  const [stream, setStream] = useState({ view, live: view.live });
  if (stream.view !== view) setStream({ view, live: view.live });
  const thread = view.meta.id;
  useEffect(() => subscribe?.(({ id, live }) => {
    if (id === thread) setStream(previous => ({ ...previous, live }));
  }, thread), [thread, subscribe]);
  // On a phone the last words can come later than the message they became.
  const last = view.items.filter(({ type }) => type === "agent" || type === "user").at(-1);
  const live = stream.live;
  const repeated = live && last?.type === "agent" && last.text.startsWith(live.text);
  const internal = view.meta.member?.chat && live && pendingMarker(live.text);
  // The agent stands still until its own question is answered. A worker's question stops only that worker.
  const open = waitingCards(view).filter(({ worker }) => !worker);
  const beside = goesOn(view);
  return <>
    {live && !repeated && !internal && <LiveWords live={live} />}
    {/* The card says that the thread waits; this says who goes on. A question about leave says that too. */}
    {open.length ? open.some(({ card }) => card.approval) || !beside ? null : <GoesOn beside={beside} /> : <Working startedAt={view.turnStartedAt} />}
  </>;
}
