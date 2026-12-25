import { waitingCards } from "./waiting";
import { cn, message } from "@/lib/utils";
import type { WaitingMessage } from "../contracts/WaitingMessage";
import { useState } from "react";
import { IconX } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import type { ThreadView } from "../contracts/ThreadView";
import type { MediaFile } from "../contracts/MediaFile";
import type { Api } from "../api";
import { moment } from "./ProviderUsage";

type Props = {
  view: ThreadView;
  held: boolean;
  pausing: boolean;
  onSteer?: () => void;
  onUnqueue(index: number): Promise<WaitingMessage | null>;
  takeBack(texts: string[]): void;
  restore(files: MediaFile[]): void;
  dismiss?: Api["dismissDelivery"];
};

export function WaitingMessages({ view, held, pausing, onSteer, onUnqueue, takeBack, restore, dismiss }: Props) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const items = view.uncertain;
  const wait = view.waitsFor;
  // While a question is open the answer comes first, so what waits after it takes one line.
  const asked = view.turnRunning && !wait && waitingCards(view).some(({ worker }) => !worker);
  const waiting = wait?.type === "time" ? `Sends ${moment(wait.at, Math.floor(Date.now() / 1000))} if Harness is open`
    : wait ? "Waiting · Sends when the project folder and a thread place are free"
      : view.turnRunning ? asked ? "Queued until you answer" : "Queued until the agent is done" : "Waiting";
  async function unqueue(index: number, edit: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const back = await onUnqueue(index);
      if (!back) setError("The waiting messages changed. Check the updated queue.");
      else if (edit) {
        takeBack([back.text]);
        restore(back.attachments);
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function resolve(then: "edit" | "send" | "remove") {
    if (!items || !dismiss || busy) return;
    setBusy(true);
    setError("");
    try {
      await dismiss(view.meta.id, items, then === "send");
      if (then === "edit") {
        takeBack(items.map(item => item.text));
        restore(items.flatMap(item => item.attachments));
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return <>
    {items?.length && <section aria-label="Unconfirmed message" className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm">
      <p>The agent never answered this message, so it may not have arrived.</p>
      <div className="mt-2 max-h-40 overflow-y-auto border-l-2 pl-3 text-muted-foreground">
        {items.map((item, i) => <div key={i} className="whitespace-pre-wrap wrap-anywhere">
          {item.text}
          {item.attachments.map(file => <p key={file.path}>{file.path}</p>)}
        </div>)}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || held || !dismiss} onClick={() => void resolve("send")}>Send again</Button>
        <Button variant="outline" size="sm" disabled={busy || !dismiss} onClick={() => void resolve("edit")}>Edit first</Button>
        <Button variant="ghost" size="sm" disabled={busy || !dismiss} onClick={() => void resolve("remove")}>Remove</Button>
      </div>
    </section>}
    {error && <p role="alert">{error}</p>}
    {view.queued.map((text, index) => (
      <div key={index} className={cn("flex items-center gap-1 rounded-xl border border-primary/25 bg-primary/5 py-1 pr-1 pl-3 text-sm", !asked && "max-sm:flex-wrap")} aria-label="Waiting message">
        <span className={asked ? "flex min-w-0 flex-1 items-baseline gap-x-2 max-sm:flex-col" : "min-w-0 flex-1 max-sm:contents"}>
          <span className={cn("block truncate", asked ? "max-sm:line-clamp-2 max-sm:whitespace-normal" : "max-sm:line-clamp-3 max-sm:basis-full max-sm:pt-1.5 max-sm:pr-2 max-sm:whitespace-normal")} title={text}>{text}</span>
          <span className={cn("block shrink-0 text-xs text-muted-foreground", !asked && "max-sm:flex-1")}>{held ? "Included when you resume" : waiting}</span>
        </span>
        {/* Spec 69: steer: stop the turn so this goes now. */}
        {!asked && <Button variant="ghost" size="xs" onClick={onSteer} disabled={held || pausing || wait?.type === "checkout" || Boolean(items)}>
          Send now
        </Button>}
        <Button variant="ghost" size="xs" disabled={busy} onClick={() => void unqueue(index, true)}>
          Edit
        </Button>
        <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label="Remove waiting message" title="Remove" disabled={busy} onClick={() => void unqueue(index, false)}>
          <IconX />
        </Button>
      </div>
    ))}
  </>;
}

export type { WaitingMessage };
