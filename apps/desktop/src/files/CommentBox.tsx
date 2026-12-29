import { useLayoutEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { sends } from "@/lib/touch";
import type { FileComment } from "./comments";
import { MentionList, useMentions } from "./mention";

interface Props {
  comment: FileComment;
  /** Whether others wait to be sent, so that this one can join them. */
  several: boolean;
  /** The box was just opened, so the user is about to write in it. */
  fresh: boolean;
  write(text: string): void;
  send(): void;
  keep(): void;
  edit(): void;
  remove(): void;
}

/** What the user says about the marked text, right under it. */
export function CommentBox({ comment, several, fresh, write, send, keep, edit, remove }: Props) {
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useMentions(comment.text, write, field);
  const draft = comment.state === "draft";
  useLayoutEffect(() => {
    if (draft && fresh) field.current?.focus({ preventScroll: true });
  }, [draft, fresh]);
  const box = "rounded-xl bg-popover text-popover-foreground shadow-sm ring-1 ring-foreground/12";
  if (!draft) return (
    <div role="note" aria-label="Comment" className={`${box} flex items-start gap-1 py-1 pr-1 pl-3 text-[13px]`}>
      <p className="min-w-0 flex-1 py-1 whitespace-pre-wrap wrap-anywhere">{comment.text}</p>
      {comment.state === "sent" ? <span className="py-1 pr-1 text-muted-foreground">Sent</span>
        : <Button size="xs" variant="ghost" className="my-0.5 pointer-coarse:h-10" onClick={edit}>Edit</Button>}
      <Button size="xs" variant="ghost" className="my-0.5 pointer-coarse:h-10" onClick={remove}>{comment.state === "sent" ? "Done" : "Remove"}</Button>
    </div>
  );
  const ready = Boolean(comment.text.trim());
  return (
    <div className={`${box} focus-within:ring-2 focus-within:ring-ring/60`}>
      <Textarea ref={field} aria-label="Comment" value={comment.text} rows={2} autoComplete="off"
        placeholder="What should change? @ names an agent or a file"
        className="min-h-14 resize-none border-0 bg-transparent px-3 py-2 text-[13px] shadow-none focus-visible:ring-0 md:text-[13px] dark:bg-transparent"
        onChange={(event) => { write(event.target.value); picker.follow(event.target); }}
        onSelect={(event) => picker.follow(event.currentTarget)}
        onKeyDown={(event) => {
          if (picker.onKey(event)) return;
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); remove(); }
          else if (sends(event)) { event.preventDefault(); if (ready) send(); }
        }} />
      <MentionList picker={picker} className="mx-1.5 mb-1.5 max-h-44 rounded-xl shadow-none" />
      <div className="flex items-center gap-1 px-1.5 pb-1.5">
        <Button size="xs" variant="ghost" className="mr-auto pointer-coarse:h-10" onClick={remove}>Cancel</Button>
        <Button size="xs" variant="ghost" className="pointer-coarse:h-10" disabled={!ready} title="Send it later, together with others" onClick={keep}>{several ? "Add to the others" : "Add more first"}</Button>
        <Button size="xs" className="pointer-coarse:h-10" disabled={!ready} onClick={send}>Send</Button>
      </div>
    </div>
  );
}
