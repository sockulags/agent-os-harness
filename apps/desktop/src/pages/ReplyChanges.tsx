import { IconChevronRight, IconX } from "@tabler/icons-react";
import { createContext, useContext, useRef, useState } from "react";

import { CodeBlock } from "@/components/code-block";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle, useDialogMount } from "@/components/ui/dialog";
import type { FileDiff } from "@/contracts/FileDiff";

export const WorkingTreeReview = createContext<(() => void) | null>(null);

function Counts({ added, removed }: Pick<FileDiff, "added" | "removed">) {
  return (
    <span className="inline-flex shrink-0 gap-2 text-xs font-medium tabular-nums">
      <span className="text-emerald-700 dark:text-emerald-400">+{added}</span>
      <span className="text-red-700 dark:text-red-400">−{removed}</span>
    </span>
  );
}

/** A saved reply can refer to another checkout or to edits that have since been committed. */
export function ReplyChanges({ diffs }: { diffs: FileDiff[] }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const mounted = useDialogMount(open);
  if (!diffs.length) return null;
  const added = diffs.reduce((sum, file) => sum + file.added, 0);
  const removed = diffs.reduce((sum, file) => sum + file.removed, 0);
  const files = `${diffs.length} ${diffs.length === 1 ? "file" : "files"}`;
  return (
    <>
      <button ref={trigger} type="button" data-kind="diffs" aria-haspopup="dialog"
        aria-label={`Review changes, ${files}, ${added} added, ${removed} removed`} title={`Review changes · ${files}`}
        className="-ml-1.5 flex w-fit items-center gap-1 rounded-lg px-1.5 py-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10"
        onClick={() => setOpen(true)}>
        <Counts added={added} removed={removed} />
        <IconChevronRight aria-hidden className="size-3 text-muted-foreground" />
      </button>
      {mounted && <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent finalFocus={trigger} className="flex max-h-[88dvh] w-[min(56rem,96vw)] flex-col overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-xl">
          <div className="flex items-center gap-3 border-b px-4 py-3">
            <DialogTitle className="text-sm">Changes in this reply</DialogTitle>
            <Counts added={added} removed={removed} />
            <DialogClose aria-label="Close review" className="ml-auto" render={<Button size="icon-sm" variant="ghost" />}><IconX /></DialogClose>
          </div>
          <div className="thin-scrollbar min-h-0 overflow-y-auto p-2 text-sm">
            {diffs.map((file, index) => <Patch key={file.path} file={file} first={index === 0} />)}
          </div>
          <WorkingTreeLink close={() => setOpen(false)} />
        </DialogContent>
      </Dialog>}
    </>
  );
}

function WorkingTreeLink({ close }: { close(): void }) {
  const review = useContext(WorkingTreeReview);
  if (!review) return null;
  return (
    <div className="flex justify-end border-t px-3 py-2">
      <Button variant="ghost" size="sm" onClick={() => { close(); review(); }}>Review working copy</Button>
    </div>
  );
}

function Patch({ file, first }: { file: FileDiff; first: boolean }) {
  const [expanded, setExpanded] = useState(first);
  const slash = Math.max(file.path.lastIndexOf("/"), file.path.lastIndexOf("\\")) + 1;
  return (
    <div>
      <button type="button" aria-expanded={expanded} title={file.path} onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-muted">
        <IconChevronRight aria-hidden className={expanded ? "size-4 shrink-0 rotate-90" : "size-4 shrink-0"} />
        <span dir="rtl" className="min-w-0 flex-1 truncate font-mono text-xs"><bdi dir="ltr"><span className="text-muted-foreground">{file.path.slice(0, slash)}</span>{file.path.slice(slash)}</bdi></span>
        <Counts {...file} />
      </button>
      {expanded && (file.patch ? <CodeBlock language="diff" code={file.patch} />
        : <p className="px-8 py-2 text-xs text-muted-foreground">No patch was recorded for this file.</p>)}
    </div>
  );
}
