import { useState } from "react";
import { IconPencil, IconCheck, IconCopy } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { ReplyButton } from "./projects/ProjectFeedback";
import { MessageBookmark } from "./ThreadNavigation";

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const messageButton = cn(buttonVariants({ variant: "ghost", size: "icon-xs" }), "text-muted-foreground");

/** 18:42 today, or "9 Dec 18:42" on another day; the ledger's time in the user's own zone. */
export function clockTime(at: string): string | null {
  const when = new Date(at);
  if (!at || Number.isNaN(when.getTime())) return null;
  const time = clock.format(when);
  return when.toDateString() === new Date().toDateString() ? time : `${date.format(when)} ${time}`;
}

/** Spec 69: a message's time and a copy button, shown while the pointer is on the message, or after a tap on it. */
export function MessageTools({ text, at, className, onEdit, author }: { text: string; at: string; className?: string; onEdit?(): void; author: "user" | "agent" }) {
  const [copied, setCopied] = useState(false);
  const time = clockTime(at);
  return (
    <div className={cn("flex h-6 pointer-coarse:h-9 items-center gap-1 text-xs text-muted-foreground opacity-0 transition-opacity pointer-coarse:hidden pointer-coarse:opacity-100 pointer-coarse:has-[[data-bookmarked]]:flex pointer-coarse:group-data-tapped/message:flex group-hover/message:opacity-100 focus-within:opacity-100 has-[[data-bookmarked]]:opacity-100", className)}>
      {time && <span title={new Date(at).toLocaleString("en-GB")}>{time}</span>}
      <ReplyButton text={text} at={at} />
      <MessageBookmark author={author} at={at} text={text} />
      {onEdit && (
        <button type="button" className={messageButton} data-slot="button" aria-label="Edit and send again" title="Edit and send again" onClick={onEdit}>
          <IconPencil />
        </button>
      )}
      {text && (
        <button type="button" className={messageButton} data-slot="button"
          aria-label={copied ? "Copied" : "Copy message"}
          onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true))}
          onMouseLeave={() => setCopied(false)}
        >
          {copied ? <IconCheck /> : <IconCopy />}
        </button>
      )}
    </div>
  );
}
