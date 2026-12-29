import { IconAppWindow, IconBrandGithub, IconClipboardCheck, IconDots, IconFileText, IconFolder, IconFolderSymlink, IconPlayerStop, IconRepeat, IconRoute, IconSearch } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { Item } from "@/components/thread-row";
import { touch } from "@/lib/touch";

interface Props {
  onGit?(): void;
  /** What the thread works in: its folder, or how workers are chosen when it has none. */
  folder?: { name: string | null; waiting: boolean; open(): void };
  onPreview(): void;
  onFiles?(): void;
  onFind(): void;
  onReport?(): void;
  onRerun?(): void;
  /** While a question waits, the field is for the answer and this is where the work is stopped. */
  onStop?(): void;
  onMove?(): void;
  /** Rename, pin and archive, as in the thread list. */
  own?: Item[];
}

/** All that a thread can show or do besides its text, by name. */
export function ThreadMenu({ onGit, folder, onPreview, onFiles, onFind, onReport, onRerun, onStop, onMove, own = [] }: Props) {
  const label = folder?.waiting ? "More · MCP servers wait for approval" : "More";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="xs" className="relative size-7 shrink-0 rounded-lg text-muted-foreground pointer-coarse:size-10 data-popup-open:bg-muted" aria-label={label} title={label} />}>
        <IconDots className="size-4" />
        {folder?.waiting && <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-amber-500" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-56">
        {onGit && <DropdownMenuItem onClick={onGit}><IconBrandGithub />{folder?.name ? `Pull requests and issues in ${folder.name}` : "Pull requests and issues"}</DropdownMenuItem>}
        {folder && <DropdownMenuItem onClick={folder.open}>{folder.name ? <IconFolder /> : <IconRoute />}{folder.name ? `Folder ${folder.name}` : "Who does what"}
          {folder.waiting && <span className="ml-auto text-xs text-amber-800 dark:text-amber-300">Needs approval</span>}</DropdownMenuItem>}
        {onFiles && <DropdownMenuItem onClick={onFiles}><IconFileText />Open a file{!touch() && <DropdownMenuShortcut>Ctrl+P</DropdownMenuShortcut>}</DropdownMenuItem>}
        <DropdownMenuItem onClick={onPreview}><IconAppWindow />Preview the app</DropdownMenuItem>
        <DropdownMenuItem onClick={onFind}><IconSearch />Find in thread{!touch() && <DropdownMenuShortcut>Ctrl+F</DropdownMenuShortcut>}</DropdownMenuItem>
        {onReport && <DropdownMenuItem onClick={onReport}><IconClipboardCheck />Review</DropdownMenuItem>}
        {onStop && <><DropdownMenuSeparator /><DropdownMenuItem onClick={onStop}><IconPlayerStop />Stop</DropdownMenuItem></>}
        {(own.length > 0 || onRerun || onMove) && <DropdownMenuSeparator />}
        {own.filter(({ label }) => label !== "Archive").map(({ label, icon, run }) => <DropdownMenuItem key={label} onClick={run}>{icon}{label}</DropdownMenuItem>)}
        {onRerun && <DropdownMenuItem title="A new thread with the same folder and first message" onClick={onRerun}><IconRepeat />Run again in a new thread</DropdownMenuItem>}
        {onMove && <DropdownMenuItem onClick={onMove}><IconFolderSymlink />Move to project…</DropdownMenuItem>}
        {own.filter(({ label }) => label === "Archive").map(({ label, icon, run }) => <DropdownMenuItem key={label} onClick={run}>{icon}{label}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
