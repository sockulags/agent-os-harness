import { useState } from "react";
import { IconPencil, IconCheck, IconCopy } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { MessageBookmark } from "./ThreadNavigation";

/** 18:42 today, or "9 Dec 18:42" on another day; the ledger's time in Lucas's own zone. */
function clockTime(at: string): string | null {
  const when = new Date(at);
  if (!at || Number.isNaN(when.getTime())) return null;
  const time = when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return when.toDateString() === new Date().toDateString() ? time : `${when.toLocaleDateString([], { day: "numeric", month: "short" })} ${time}`;
}

/** Spec 69: a message's time and a copy button, shown while the pointer is on the message. */
export function MessageTools({ text, at, className, onEdit, author }: { text: string; at: string; className?: string; onEdit?(): void; author: "user" | "agent" }) {
  const [copied, setCopied] = useState(false);
  const time = clockTime(at);
  return (
    <div className={cn("flex h-6 items-center gap-1 text-[0.7rem] text-muted-foreground opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100 has-[[data-bookmarked]]:opacity-100", className)}>
      {time && <span title={new Date(at).toLocaleString()}>{time}</span>}
      <MessageBookmark author={author} at={at} text={text} />
      {onEdit && (
        <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label="Edit and send again" title="Edit and send again" onClick={onEdit}>
          <IconPencil />
        </Button>
      )}
      {text && (
        <Button
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground"
          aria-label={copied ? "Copied" : "Copy message"}
          onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true))}
          onMouseLeave={() => setCopied(false)}
        >
          {copied ? <IconCheck /> : <IconCopy />}
        </Button>
      )}
    </div>
  );
}
