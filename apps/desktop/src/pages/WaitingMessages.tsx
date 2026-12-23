import { message } from "@/lib/utils";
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
  const waiting = wait?.type === "time" ? `Sends ${moment(wait.at, Math.floor(Date.now() / 1000))} if Harness is open`
    : wait ? "Waiting · Sends when the project folder and a thread place are free"
      : view.turnRunning ? "Sends when this turn ends" : "Waiting";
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
      <div key={index} className="flex max-w-[80%] flex-col items-end gap-1 self-end" aria-label="Waiting message">
        <div className="rounded-2xl rounded-br-md border border-primary/25 bg-primary/10 px-4 py-2.5 text-[0.9375rem] leading-relaxed whitespace-pre-wrap wrap-anywhere text-foreground">{text}</div>
        <div className="flex flex-wrap items-center justify-end gap-1 text-xs text-muted-foreground">
          <span className="mr-1">{held ? "Included when you resume" : waiting}</span>
          {/* Spec 69: steer: stop the turn so this goes now. */}
          <Button variant="ghost" size="xs" className="h-5 px-1.5 text-[0.7rem]" onClick={onSteer} disabled={held || pausing || wait?.type === "checkout" || Boolean(items)}>
            Send now
          </Button>
          <Button variant="ghost" size="xs" className="h-5 px-1.5 text-[0.7rem]" disabled={busy} onClick={() => void unqueue(index, true)}>
            Edit
          </Button>
          <Button variant="ghost" size="icon-xs" className="size-5" aria-label="Remove waiting message" disabled={busy} onClick={() => void unqueue(index, false)}>
            <IconX />
          </Button>
        </div>
      </div>
    ))}
  </>;
}

export type { WaitingMessage };
