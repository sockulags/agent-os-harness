import { IconChevronRight, IconCircle, IconCircleCheck, IconSend } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ChangedFile } from "@/contracts/ChangedFile";
import type { ChangeList } from "@/contracts/ChangeList";
import type { FilePatch } from "@/contracts/FilePatch";
import { cn, message } from "@/lib/utils";
import { CommentBox, PatchLines } from "./PatchLines";
import { ReviewMerge, type MergeApi } from "./ReviewMerge";
import { fileState, readDraft, reviewMessage, stampOf, waiting, writeDraft, type ReviewComment, type ReviewDraft } from "./reviewDraft";

export interface ChangesApi extends MergeApi {
  threadChanges?(id: string, base: string | null): Promise<ChangeList>;
  filePatch?(id: string, base: string, path: string, seen: string | null): Promise<FilePatch>;
  keepSeen?(id: string, base: string, path: string, stamp: string): Promise<void>;
}

interface Props {
  id: string;
  api: ChangesApi;
  /** The files may still change. */
  busy: boolean;
  /** Set while the agent waits for an answer in the thread behind this view. */
  onAnswer?(): void;
  /** Changes when the files should be read again. */
  revision: string;
  send(text: string): Promise<boolean>;
}

const MANY = 15;
/** Files drawn at a time, so a change with thousands of files stays quick to use. */
const ROWS = 100;
/** What was written comes before what is gone and what cannot be read here. */
const WEIGHT = { edited: 0, added: 0, deleted: 1, binary: 2 };
const KIND = { added: "New", deleted: "Deleted", binary: "Not text", edited: "" };

/** The user reads the change file by file, comments, sends a round to the agent and merges what is right. */
export function ReviewChanges({ id, api, busy, onAnswer, revision, send }: Props) {
  const [draft, setDraft] = useState(() => readDraft(id));
  const [list, setList] = useState<ChangeList>();
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [rows, setRows] = useState(ROWS);
  const [noted, setNoted] = useState(false);
  const [sending, setSending] = useState(false);
  const base = useRef(draft.base);
  const begun = useRef(false);
  const change = (update: (draft: ReviewDraft) => ReviewDraft) => setDraft((current) => {
    const next = update(current);
    writeDraft(id, next);
    return next;
  });

  useEffect(() => {
    let active = true;
    api.threadChanges!(id, base.current ?? null).then((next) => {
      if (!active) return;
      base.current = next.base;
      setError("");
      setList({ ...next, files: [...next.files].sort((a, b) => WEIGHT[a.kind] - WEIGHT[b.kind]) });
      // The first one to read is open from the start. After that the reader decides.
      if (!begun.current) {
        begun.current = true;
        const known = readDraft(id);
        setOpen(next.files.find((file) => WEIGHT[file.kind] === 0 && fileState(file, known) !== "read")?.path ?? null);
      }
    }, (failure: unknown) => { if (active) setError(message(failure)); });
    return () => { active = false; };
  }, [api, id, revision]);

  if (!list) return error ? <p role="alert" className="text-destructive">{error}</p> : <p role="status">Reading the changes…</p>;
  const { files } = list;
  const ready = waiting(draft);
  const unread = files.filter((file) => fileState(file, draft) !== "read");
  const shown = files.filter((file) => file.path.toLowerCase().includes(filter.trim().toLowerCase()));
  // The next unread file may be further down than what is drawn.
  const drawn = shown.slice(0, Math.max(rows, shown.findIndex((file) => file.path === open) + 1));
  const added = files.reduce((sum, file) => sum + file.added, 0);
  const removed = files.reduce((sum, file) => sum + file.removed, 0);

  const markRead = async (file: ChangedFile) => {
    // Without the contents a later round shows the whole change instead of only what is new.
    if (file.stamp) await api.keepSeen?.(id, list.base, file.path, file.stamp);
    change((current) => ({ ...current, base: list.base, seen: { ...current.seen, [file.path]: stampOf(file) } }));
  };
  const add = (comment: Omit<ReviewComment, "id">) => change((current) => ({
    ...current, base: list.base, comments: [...current.comments, { ...comment, id: crypto.randomUUID() }],
  }));
  const submit = async (note: string) => {
    setSending(true);
    setError("");
    try {
      const commented = new Set(ready.map((comment) => comment.path));
      // A commented file counts as read, so the next round shows what the agent did about it.
      for (const file of files) {
        if (commented.has(file.path) && fileState(file, draft) !== "read") await markRead(file);
      }
      if (!await send(reviewMessage(ready, note))) throw new Error("The comments could not be sent. They are still here.");
      // An edit replaces the comment object but keeps its id. Only the submitted version was sent.
      const sent = new Set(ready);
      change((current) => ({
        ...current, round: current.round + 1,
        comments: current.comments.map((comment) => sent.has(comment) ? { ...comment, round: current.round + 1 } : comment),
      }));
      return true;
    } catch (failure) {
      setError(message(failure));
      return false;
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex min-h-full flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="text-sm font-medium text-foreground">{files.length - unread.length} of {files.length} read</span>
        <Counts added={added} removed={removed} />
        {draft.round > 0 && <span>{draft.round === 1 ? "1 round sent" : `${draft.round} rounds sent`}</span>}
        {busy && !onAnswer && <span role="status">The agent is working. The files may still change.</span>}
        {onAnswer && <Button size="xs" variant="ghost" className="-my-1 ml-auto text-foreground" title="The agent is waiting for your answer" onClick={onAnswer}>Go to the question</Button>}
        {files.length > MANY && <Input className="ml-auto h-7 w-52 text-xs" aria-label="Filter files" placeholder="Filter files" value={filter} onChange={(event) => setFilter(event.target.value)} />}
      </div>
      {!list.whole && <p className="rounded-lg bg-foreground/[0.05] px-3 py-2">More files have changed than this list shows. The rest did not fit, or are outside the project folder.</p>}
      {files.length === 0 && <p>No files have changed.</p>}
      <ul className="flex flex-col gap-1.5" aria-label="Changed files">
        {drawn.map((file) => (
          <FileRow key={file.path} id={id} api={api} base={list.base} file={file} draft={draft} open={open === file.path}
            onOpen={(next) => setOpen(next ? file.path : null)}
            onRead={async () => {
              await markRead(file);
              const after = shown.slice(shown.indexOf(file) + 1).concat(shown).find((other) => other !== file && unread.includes(other));
              setOpen(after?.path ?? null);
            }}
            onUnread={() => change((current) => ({ ...current, seen: Object.fromEntries(Object.entries(current.seen).filter(([path]) => path !== file.path)) }))}
            onAdd={add}
            onEdit={(comment, text) => change((current) => ({ ...current, comments: current.comments.map((old) => old.id === comment.id ? { ...old, text, round: undefined } : old) }))}
            onRemove={(comment) => change((current) => ({ ...current, comments: current.comments.filter((old) => old.id !== comment.id) }))} />
        ))}
      </ul>
      {shown.length > drawn.length && <Button variant="outline" size="sm" className="self-start" onClick={() => setRows(drawn.length + ROWS)}>Show more files ({shown.length - drawn.length} left)</Button>}
      <Orphans comments={draft.comments.filter((comment) => !files.some((file) => file.path === comment.path))}
        onRemove={(comment) => change((current) => ({ ...current, comments: current.comments.filter((old) => old.id !== comment.id) }))} />
      <footer className="sticky z-20 -bottom-5 -mx-5 mt-auto -mb-5 flex flex-col gap-2.5 border-t bg-popover px-5 py-3">
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <Round ready={ready.length} sending={sending} onNoted={setNoted} onSend={submit} />
        {files.length > 0 && <ReviewMerge api={api} id={id} list={list} unread={unread.length} comments={ready.length + (noted ? 1 : 0)} busy={busy}
          ask={async (text) => { if (!await send(text)) throw new Error("The message could not be sent. Try again."); }}
          onMerged={() => writeDraft(id, null)} />}
      </footer>
    </div>
  );
}

/** A side with nothing in it says nothing. */
function Counts({ added, removed, className }: { added: number; removed: number; className?: string }) {
  return <span className={cn("space-x-1 tabular-nums", className)}>
    {added > 0 && <span className="text-emerald-700 dark:text-emerald-400">+{added}</span>}
    {removed > 0 && <span className="text-red-700 dark:text-red-400">−{removed}</span>}
  </span>;
}

/** Keeps what is typed to itself, so each key does not draw the files again. */
function Round({ ready, sending, onNoted, onSend }: { ready: number; sending: boolean; onNoted(noted: boolean): void; onSend(note: string): Promise<boolean> }) {
  const [note, setNote] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const write = (text: string) => { setNote(text); onNoted(Boolean(text.trim())); };
  return (
    <div className="flex items-end gap-2">
      <textarea ref={field} aria-label="Comment on the whole change" placeholder="Comment on the whole change" rows={1} value={note} onChange={(event) => write(event.target.value)}
        className="field-sizing-content max-h-32 min-w-0 flex-1 resize-none rounded-lg border bg-transparent px-3 py-1.5 text-sm pointer-coarse:min-h-10 pointer-coarse:py-2" />
      <Button disabled={sending || (!ready && !note.trim())} onClick={() => void onSend(note).then((sent) => { if (sent && field.current?.value === note) write(""); })}>
        <IconSend />{sending ? "Sending…" : ready ? `Send ${ready} ${ready === 1 ? "comment" : "comments"}` : "Send"}
      </Button>
    </div>
  );
}

/** Comments on files that no longer differ. */
function Orphans({ comments, onRemove }: { comments: ReviewComment[]; onRemove(comment: ReviewComment): void }) {
  if (!comments.length) return null;
  return (
    <section aria-label="Comments on files without changes" className="flex flex-col gap-2">
      <h3 className="text-xs text-muted-foreground">These files no longer have changes</h3>
      {comments.map((comment) => (
        <div key={comment.id} className="flex items-start gap-2 rounded-xl border px-3 py-2">
          <p className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere"><code className="block text-xs text-muted-foreground">{comment.path}</code>{comment.text}</p>
          <Button size="xs" variant="ghost" onClick={() => onRemove(comment)}>Remove</Button>
        </div>
      ))}
    </section>
  );
}

function Comment({ comment, onEdit, onRemove }: { comment: ReviewComment; onEdit(text: string): void; onRemove(): void }) {
  const [editing, setEditing] = useState(false);
  if (editing) return <CommentBox label="Edit comment" initial={comment.text} onCancel={() => setEditing(false)} onSave={(text) => { onEdit(text); setEditing(false); }} />;
  return (
    <div className="flex items-start gap-2 rounded-xl border bg-popover px-3 py-2 text-sm">
      <div className="min-w-0 flex-1">
        <p className="whitespace-pre-wrap wrap-anywhere">{comment.text}</p>
        {comment.round !== undefined && <p className="text-xs text-muted-foreground">{comment.line && `Line ${comment.line.number} · `}Sent in round {comment.round}</p>}
      </div>
      {comment.round === undefined && <Button size="xs" variant="ghost" onClick={() => setEditing(true)}>Edit</Button>}
      <Button size="xs" variant="ghost" onClick={onRemove}>{comment.round === undefined ? "Remove" : "Done"}</Button>
    </div>
  );
}

interface RowProps {
  id: string; api: ChangesApi; base: string; file: ChangedFile; draft: ReviewDraft; open: boolean;
  onOpen(open: boolean): void;
  onRead(): Promise<void>;
  onUnread(): void;
  onAdd(comment: Omit<ReviewComment, "id">): void;
  onEdit(comment: ReviewComment, text: string): void;
  onRemove(comment: ReviewComment): void;
}

function FileRow({ id, api, base, file, draft, open, onOpen, onRead, onUnread, onAdd, onEdit, onRemove }: RowProps) {
  const state = fileState(file, draft);
  const seen = state === "changed" ? draft.seen[file.path]! : null;
  const [everything, setEverything] = useState(false);
  const [patch, setPatch] = useState<{ key: string; data?: FilePatch; error?: string }>();
  const [whole, setWhole] = useState(false);
  const [problem, setProblem] = useState("");
  const since = everything ? null : seen;
  const key = [base, stampOf(file), since].join(" ");
  const row = useRef<HTMLLIElement>(null);
  const comments = draft.comments.filter((comment) => comment.path === file.path);

  useEffect(() => {
    if (!open) return;
    let active = true;
    api.filePatch!(id, base, file.path, since).then(
      (data) => { if (active) setPatch({ key, data }); },
      (failure: unknown) => { if (active) setPatch({ key, error: message(failure) }); },
    );
    return () => { active = false; };
  }, [api, id, base, file.path, since, key, open]);
  // One that is open from the start stays under what the agent wrote about the change.
  const wasShut = useRef(false);
  useEffect(() => {
    if (open && wasShut.current) row.current?.scrollIntoView?.({ block: "start" });
    wasShut.current ||= !open;
  }, [open]);

  const current = patch?.key === key ? patch : undefined;
  const slash = file.path.lastIndexOf("/") + 1;
  const about = [file.path, KIND[file.kind], state === "changed" ? "Changed since you read it" : "", comments.length ? `${comments.length} ${comments.length === 1 ? "comment" : "comments"}` : "",
    file.kind === "binary" ? "" : `${file.added} added, ${file.removed} removed`].filter(Boolean).join(", ");
  const show = (comment: ReviewComment) => <Comment comment={comment} onEdit={(text) => onEdit(comment, text)} onRemove={() => onRemove(comment)} />;
  return (
    <li ref={row} className="scroll-mt-2 rounded-xl border">
      <div className={cn("sticky -top-5 z-10 flex items-center gap-2 rounded-xl bg-popover pr-2", open && "rounded-b-none border-b")}>
        <button type="button" aria-expanded={open} aria-label={about} onClick={() => onOpen(!open)} className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-3 py-2 pointer-coarse:min-h-11 text-left hover:bg-foreground/5">
          <IconChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
          <span className="flex min-w-0 font-mono text-xs max-sm:flex-1 max-sm:flex-col-reverse" title={file.path}>
            <span className="min-w-0 truncate text-muted-foreground">{file.path.slice(0, slash)}</span><span className={cn("max-w-full min-w-0 shrink-[0.05] truncate", state !== "read" && "font-semibold")}>{file.path.slice(slash)}</span>
          </span>
          {KIND[file.kind] && <span className="shrink-0 text-xs text-muted-foreground">{KIND[file.kind]}</span>}
          {state === "changed" && <span className="shrink-0 rounded-md bg-foreground/[0.08] px-1.5 text-xs">Changed since you read it</span>}
          {comments.length > 0 && <span className="shrink-0 text-xs text-muted-foreground">{comments.length} {comments.length === 1 ? "comment" : "comments"}</span>}
          {file.kind !== "binary" && <Counts className="ml-auto shrink-0 text-xs" added={file.added} removed={file.removed} />}
        </button>
        <Button size="xs" variant="ghost" aria-pressed={state === "read"} aria-label={state === "read" ? `Mark ${file.path} as not read` : `Mark ${file.path} as read`}
          onClick={() => {
            setProblem("");
            if (state === "read") onUnread();
            else void onRead().catch((failure: unknown) => setProblem(message(failure)));
          }}>
          {state === "read" ? <IconCircleCheck className="text-emerald-700 dark:text-emerald-400" /> : <IconCircle className="text-muted-foreground" />}{state === "read" ? "Read" : "Mark read"}
        </Button>
      </div>
      {problem && <p role="alert" className="px-3 py-2 text-xs text-destructive">{problem}</p>}
      {open && (
        <div>
          {current?.error ? <p role="alert" className="p-3 text-destructive">{current.error}</p> : !current?.data ? <p role="status" className="p-3 text-muted-foreground">Loading…</p> : (
            <>
              <div className="flex flex-wrap items-center gap-2 px-3 pt-2 text-xs text-muted-foreground empty:hidden">
                {seen && <span>{current.data.since ? "Only what is new since you read it." : everything ? "The whole change." : "What you read before is no longer saved, so this is the whole change."}</span>}
                {seen && (current.data.since || everything) && <Button size="xs" variant="outline" onClick={() => setEverything(!everything)}>{everything ? "Show only what is new" : "Show the whole change"}</Button>}
              </div>
              {current.data.patch || comments.length > 0 ? (
                <PatchLines key={key} patch={current.data.patch} comments={comments} onAdd={(line, text) => onAdd({ path: file.path, line, text })}>{show}</PatchLines>
              ) : null}
              {!current.data.patch && <p className="p-3 text-muted-foreground">{file.kind === "binary" ? "This file is not text, or it is too large to show." : "There are no text changes to show."}</p>}
              {current.data.cut && <p className="p-3">Only the beginning of this large file is shown.</p>}
            </>
          )}
          <div className="border-t p-2">
            {whole ? <CommentBox label={`Comment on ${file.path}`} onCancel={() => setWhole(false)} onSave={(text) => { onAdd({ path: file.path, text }); setWhole(false); }} />
              : <Button size="xs" variant="ghost" onClick={() => setWhole(true)}>Comment on the whole file</Button>}
          </div>
        </div>
      )}
    </li>
  );
}
