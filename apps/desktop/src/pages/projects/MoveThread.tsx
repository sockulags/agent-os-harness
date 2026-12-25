import { IconCheck, IconX } from "@tabler/icons-react";
import { useState } from "react";

import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { Project } from "@/contracts/Project";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { message } from "@/lib/utils";

interface Props {
  row: ThreadRow;
  projects: Project[];
  move(project: string | null): Promise<void>;
  onClose(): void;
}

/** Puts a thread in a project, in another one, or lets it stand alone again. */
export function MoveThread({ row, projects, move, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = row.meta.member?.project ?? null;
  const pick = async (project: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await move(project);
      onClose();
    } catch (failure) {
      setError(message(failure));
      setBusy(false);
    }
  };
  const places = [...projects.map(({ id, name }) => ({ id: id as string | null, name })), { id: null, name: "Outside projects" }];
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[90vh] w-[min(26rem,94vw)] flex-col overflow-y-auto rounded-2xl border bg-popover p-5 text-popover-foreground shadow-xl">
        <div className="mb-1 flex items-center justify-between">
          <DialogTitle className="text-base">Move to a project</DialogTitle>
          <DialogClose aria-label="Close" render={<Button size="icon-sm" variant="ghost" className="pointer-coarse:size-10" />}><IconX /></DialogClose>
        </div>
        <p className="mb-3 text-sm text-muted-foreground wrap-anywhere">“{row.meta.title}” keeps its history and folder. In a project, the chat can follow it and give it messages.</p>
        <ul className="flex flex-col gap-1">
          {places.map(({ id, name }) => (
            <li key={id ?? "none"}>
              <button type="button" disabled={busy || id === now} aria-current={id === now} onClick={() => void pick(id)}
                className="flex min-h-10 w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm hover:bg-foreground/5 disabled:opacity-60">
                <span className="truncate">{name}</span>{id === now && <IconCheck className="size-4 shrink-0" />}
              </button>
            </li>
          ))}
        </ul>
        {error && <ErrorText className="mt-3">{error}</ErrorText>}
      </DialogContent>
    </Dialog>
  );
}
