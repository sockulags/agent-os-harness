import { IconMessagePlus } from "@tabler/icons-react";
import { useMemo, useState, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { touch } from "@/lib/touch";
import { cn } from "@/lib/utils";
import type { ReviewComment } from "./reviewDraft";

export type PatchLine = { kind: "hunk" | "same" | "old" | "new"; old: number; new: number; text: string };

/** The lines of one file's hunks, numbered as in the file. */
export function patchLines(patch: string): PatchLine[] {
  const lines: PatchLine[] = [];
  let before = 0;
  let after = 0;
  for (const raw of patch.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)/.exec(raw);
    if (hunk) {
      before = Number(hunk[1]);
      after = Number(hunk[2]);
      lines.push({ kind: "hunk", old: before, new: after, text: hunk[3] ?? "" });
    } else if (raw.startsWith("+")) lines.push({ kind: "new", old: before, new: after++, text: raw.slice(1) });
    else if (raw.startsWith("-")) lines.push({ kind: "old", old: before++, new: after, text: raw.slice(1) });
    else if (raw.startsWith(" ")) lines.push({ kind: "same", old: before++, new: after++, text: raw.slice(1) });
  }
  return lines;
}

/** Enough for almost every file, and few enough that a huge one opens at once. */
const STEP = 400;

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (!step || !(event.target instanceof HTMLButtonElement) || !event.target.dataset.line) return;
  const lines = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-line]")];
  lines[lines.indexOf(event.target) + step]?.focus();
  event.preventDefault();
}

interface Props {
  patch: string;
  comments: ReviewComment[];
  onAdd(line: NonNullable<ReviewComment["line"]>, text: string): void;
  /** How a saved comment looks, with its own way to change it. */
  children(comment: ReviewComment): React.ReactNode;
}

/** One file's changes. The number beside a line opens a comment on it. */
export function PatchLines({ patch, comments, onAdd, children }: Props) {
  const lines = useMemo(() => patchLines(patch), [patch]);
  const [shown, setShown] = useState(STEP);
  const [open, setOpen] = useState<number | null>(null);
  const sideOf = (line: PatchLine) => line.kind === "old" ? "old" as const : "new" as const;
  const at = (comment: ReviewComment) => lines.findIndex((line) => line.kind !== "hunk" && comment.line?.side === sideOf(line)
    && line[sideOf(line)] === comment.line.number && line.text === comment.line.text);
  const placed = comments.map((comment) => ({ comment, at: at(comment) }));
  // The line may be gone or moved since the comment was written.
  const loose = placed.filter((entry) => entry.at < 0);
  const first = lines.findIndex((line) => line.kind !== "hunk");
  return (
    <div>
      {loose.length > 0 && <div className="flex flex-col gap-2 p-3">{loose.map(({ comment }) => <div key={comment.id}>{children(comment)}</div>)}</div>}
      <div className="py-1 font-mono text-xs leading-5 pointer-coarse:leading-8" onKeyDown={moveFocus}>
        {lines.slice(0, shown).map((line, index) => {
          if (line.kind === "hunk") return index === 0 && !line.text ? null : <div key={index} className="my-1 truncate bg-muted/60 px-3 py-0.5 text-muted-foreground">⋯ {line.text}</div>;
          const side = sideOf(line);
          const number = line[side];
          return (
            <div key={index}>
              <div onClick={(event) => {
                // A finger hits the line more easily than its number.
                if (touch() && !(event.target instanceof Element && event.target.closest("button"))) setOpen(open === index ? null : index);
              }} className={cn("group/line flex", line.kind === "new" && "bg-emerald-500/12", line.kind === "old" && "bg-red-500/12")}>
                <button type="button" data-line={index} tabIndex={index === first ? 0 : -1} aria-expanded={open === index}
                  aria-label={`Comment on ${side === "old" ? "removed line" : "line"} ${number}`} onClick={() => setOpen(open === index ? null : index)}
                  className="relative w-14 shrink-0 cursor-pointer pr-2 text-right text-muted-foreground tabular-nums select-none hover:bg-foreground/10 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  <IconMessagePlus aria-hidden className="absolute top-0.5 left-1 size-4 opacity-0 group-hover/line:opacity-100" />{number}
                </button>
                <span className="w-4 shrink-0 text-center text-muted-foreground select-none" aria-hidden>{line.kind === "new" ? "+" : line.kind === "old" ? "−" : ""}</span>
                <span className="min-w-0 flex-1 pr-3 whitespace-pre-wrap wrap-anywhere">{line.text || " "}</span>
              </div>
              {placed.filter((entry) => entry.at === index).map(({ comment }) => <div key={comment.id} className="px-3 py-2 font-sans">{children(comment)}</div>)}
              {open === index && (
                <div className="px-3 py-2 font-sans">
                  <CommentBox label={`Comment on line ${number}`} onCancel={() => setOpen(null)} onSave={(text) => {
                    onAdd({ number, side, text: line.text }, text);
                    setOpen(null);
                  }} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {lines.length > shown && (
        <Button variant="ghost" size="sm" className="m-2" onClick={() => setShown(shown + STEP * 5)}>
          Show more lines ({lines.length - shown} left)
        </Button>
      )}
    </div>
  );
}

export function CommentBox({ label, initial = "", onSave, onCancel }: { label: string; initial?: string; onSave(text: string): void; onCancel(): void }) {
  const [text, setText] = useState(initial);
  const save = () => { if (text.trim()) onSave(text.trim()); };
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-popover p-2 text-sm">
      <textarea autoFocus aria-label={label} rows={2} value={text} placeholder="What should change?" onChange={(event) => setText(event.target.value)}
        className="field-sizing-content max-h-60 w-full resize-none bg-transparent px-1 outline-none"
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); save(); }
          if (event.key === "Escape") { event.stopPropagation(); onCancel(); }
        }} />
      <div className="flex justify-end gap-1.5">
        <Button size="xs" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="xs" disabled={!text.trim()} onClick={save}>Save comment</Button>
      </div>
    </div>
  );
}
