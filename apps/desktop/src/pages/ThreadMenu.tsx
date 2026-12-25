import { IconClipboardCheck, IconDots, IconFolderSymlink, IconRepeat } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** What a thread can do that is not worth a place of its own on the screen. */
export function ThreadMenu({ onReport, onRerun, onMove }: { onReport?(): void; onRerun?(): void; onMove?(): void }) {
  if (!onReport && !onRerun && !onMove) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="xs" className="size-7 rounded-lg text-muted-foreground data-popup-open:bg-muted" aria-label="More" title="More" />}>
        <IconDots className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-56">
        {onReport && <DropdownMenuItem onClick={onReport}><IconClipboardCheck />Open report</DropdownMenuItem>}
        {onRerun && <DropdownMenuItem title="A new thread with the same folder and first message" onClick={onRerun}><IconRepeat />Run again in a new thread</DropdownMenuItem>}
        {onMove && <DropdownMenuItem onClick={onMove}><IconFolderSymlink />Move to project…</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
