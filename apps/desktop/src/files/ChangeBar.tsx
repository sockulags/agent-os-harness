import { IconArrowDown, IconArrowUp } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";

/** Every change still to look at, with a way to each and an answer for all. */
export function ChangeBar({ count, jump, settle }: { count: number; jump(step: 1 | -1): void; settle(keep: boolean): void }) {
  if (!count) return null;
  return (
    <div role="group" aria-label="Changes in the file" className="flex shrink-0 items-center gap-1 border-y border-foreground/8 py-1 pr-2 pl-4 text-[13px]">
      <span className="mr-1">{count === 1 ? "1 change" : `${count} changes`}</span>
      <Button size="xs" variant="ghost" className="pointer-coarse:size-10" aria-label="Previous change" title="Previous change" onClick={() => jump(-1)}><IconArrowUp /></Button>
      <Button size="xs" variant="ghost" className="pointer-coarse:size-10" aria-label="Next change" title="Next change" onClick={() => jump(1)}><IconArrowDown /></Button>
      <Button size="xs" variant="ghost" className="ml-auto pointer-coarse:h-10" onClick={() => settle(false)}>Undo all</Button>
      <Button size="xs" className="pointer-coarse:h-10" onClick={() => settle(true)}>Keep all</Button>
    </div>
  );
}

export function SendComments({ count, send }: { count: number; send(): void }) {
  if (!count) return null;
  return (
    <footer className="flex shrink-0 items-center justify-end border-t border-foreground/8 px-3 py-2">
      <Button size="sm" className="pointer-coarse:h-10" onClick={send}>{count === 1 ? "Send 1 comment" : `Send ${count} comments`}</Button>
    </footer>
  );
}
