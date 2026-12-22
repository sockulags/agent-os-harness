import { verificationLabel, VerificationNotice, verificationRows } from "./Verification";
import { IconChevronRight, IconFiles, IconListCheck, IconRefresh, IconX } from "@tabler/icons-react";
import { memo, useMemo, useEffect, useRef, useState } from "react";

import { CodeBlock, Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { useDialogMount, Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { ArtifactPreview } from "@/contracts/ArtifactPreview";
import type { ReviewArtifact } from "@/contracts/ReviewArtifact";
import type { ThreadReview } from "@/contracts/ThreadReview";
import type { ThreadView } from "@/contracts/ThreadView";
import { asksForProof } from "@/lib/skills";
import { cn } from "@/lib/utils";

export type LoadArtifact = (id: string, run: string, path: string) => Promise<ArtifactPreview>;
export type LoadReview = (id: string, includeDiff?: boolean) => Promise<ThreadReview>;

const sections = ["Report", "Changes", "Verification", "Review", "Decisions"] as const;
type Section = typeof sections[number];

interface Snapshot {
  id: string;
  key: string;
  includesDiff: boolean;
  data?: ThreadReview;
  error?: string;
}

/** The sections that have something in them, the most useful first. */
function filled(data: ThreadReview): Section[] {
  const has: Record<Section, boolean> = {
    Report: Boolean(data.summary),
    Verification: verificationRows(data).length > 0 || Boolean(data.verification),
    Review: data.reviews.length > 0,
    Decisions: data.decisions.length > 0,
    Changes: data.files.length > 0 || Boolean(data.diff),
  };
  return (["Report", "Verification", "Review", "Decisions", "Changes"] as const).filter((name) => has[name]);
}

/** Share one request between the narrow popover and the side panel. Streaming words never trigger a Git read. */
export function useThreadReview(view: ThreadView, load?: LoadReview, artifact?: LoadArtifact, details = true) {
  const { id } = view.meta;
  const chip = useRef<HTMLButtonElement>(null);
  const [popover, setPopover] = useState(false);
  const [dialog, setDialog] = useState<{ id: string; section: Section } | null>(null);
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const asked = useMemo(() => asksForProof(view.items), [view.items]);
  const key = JSON.stringify([id, view.run.run, view.run.phase, view.run.edited, view.run.planRevision, view.run.acceptance, view.run.verified, view.run.blocked?.reason, view.run.interrupted, view.turnRunning, view.turnRunning ? null : view.lastActivityAt, revision]);
  const current = snapshot?.key === key ? snapshot : null;
  const wanted = dialog?.id === id ? dialog.section : null;
  // Without a report the dialog opens on the first thing there is.
  const section = wanted === "Report" && current?.data ? filled(current.data)[0] ?? wanted : wanted;
  // An older answer for the same thread counts until the new one is here, so the panel does not blink.
  const known = snapshot?.id === id ? snapshot.data : undefined;
  const hasRows = Boolean(known && reviewRows(known, asked).length);
  const includeDiff = section === "Changes" || Boolean(current?.includesDiff);
  const visible = details || popover || section !== null;
  const needsLoad = visible && (!current || (includeDiff && !current.includesDiff));
  useEffect(() => {
    if (!load || !needsLoad) return;
    let active = true;
    const request = { id, key, includesDiff: includeDiff };
    load(id, includeDiff).then(
      (data) => { if (active) setSnapshot({ ...request, data }); },
      (error: unknown) => { if (active) setSnapshot({ ...request, error: String(error) }); },
    );
    return () => { active = false; };
  }, [id, key, includeDiff, needsLoad, load]);

  return useMemo(() => load ? {
    chip,
    setPopover,
    visible,
    asked,
    hasRows,
    id,
    artifact,
    section,
    data: current?.data,
    error: current?.error,
    loading: needsLoad,
    show: (next: Section) => {
      if (!section) setRevision((value) => value + 1);
      setDialog({ id, section: next });
    },
    close: () => setDialog(null),
    refresh: () => setRevision((value) => value + 1),
  } : null, [load, id, artifact, section, current, needsLoad, visible, asked, hasRows]);
}

export type ReviewControls = NonNullable<ReturnType<typeof useThreadReview>>;

interface Row { name: string; section: Section; Icon: typeof IconFiles; note: string; warn?: boolean }

function reviewRows(data: ThreadReview, asked: boolean): Row[] {
  const status = data.verification?.status;
  const rows = verificationRows(data);
  const confirmed = rows.filter((claim) => claim.verdict === "VERIFIED").length;
  const failed = status === "failed" || status === "blocked" || rows.some((claim) => /^FAIL/i.test(claim.verdict));
  const open = status ? status !== "current" : confirmed !== rows.length;
  const links: Row[] = [];
  if (data.files.length) links.push({ name: "Changes", section: "Changes", Icon: IconFiles, note: `${data.files.length} ${data.files.length === 1 ? "file" : "files"}` });
  if (failed || (asked && (rows.length || status))) {
    links.push({ name: "Evidence", section: "Verification", Icon: IconListCheck, warn: open,
      note: status && status !== "current" ? verificationLabel[status] : `${confirmed}/${rows.length} confirmed` });
  }
  return links;
}

/** The changes, and the evidence when the user asked for it or a check says no. The whole report is in the thread's menu. */
export function ReviewLinks({ review }: { review: ReviewControls }) {
  const { data, asked } = review;
  if (review.error) {
    return (
      <div className="mt-1 border-t pt-2">
        <Button size="sm" variant="secondary" className="w-full rounded-lg text-xs text-destructive" onClick={() => review.show("Report")}>Review unavailable</Button>
      </div>
    );
  }
  const links = data ? reviewRows(data, asked) : [];
  if (!links.length) return null;
  return (
    <div className="mt-1 flex flex-col border-t pt-1">
      {links.map(({ name, section, Icon, note, warn }) => (
        <button key={name} type="button" className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[0.8125rem] transition-colors hover:bg-foreground/5" onClick={() => review.show(section)}>
          <Icon className="size-3.5 text-muted-foreground" />
          {name}
          <span className={cn("ml-auto text-xs text-muted-foreground tabular-nums", warn && "rounded-md bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-900 dark:text-amber-200")}>{note}</span>
          <IconChevronRight className="size-3 text-muted-foreground" />
        </button>
      ))}
    </div>
  );
}

function EvidenceFile({ file, id, run, load }: { file: ReviewArtifact; id: string; run: string | null; load?: LoadArtifact }) {
  const [preview, setPreview] = useState<ArtifactPreview>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const label = { before: "Before", after: "After", log: "Log" }[file.side];

  async function toggle() {
    if (preview) {
      setPreview(undefined);
      return;
    }
    if (!load || !run) {
      setError("Evidence unavailable for this run.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      setPreview(await load(id, run, file.path));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border">
      <button type="button" className="flex w-full flex-wrap items-baseline gap-2 p-3 text-left hover:bg-muted" aria-expanded={!!preview} disabled={loading} onClick={() => void toggle()}>
        <span className="text-xs font-medium">{label}</span>
        <code className="break-all text-xs text-muted-foreground">{file.path}</code>
        <span className="ml-auto text-xs text-primary">{loading ? "Loading…" : preview ? "Hide" : error ? "Retry" : "View"}</span>
      </button>
      {error && <p role="alert" className="px-3 pb-3 text-xs text-destructive">{error}</p>}
      {preview?.kind === "text" && <pre className="max-h-80 overflow-auto border-t bg-muted/40 p-3 text-xs whitespace-pre-wrap">{preview.content}</pre>}
      {preview?.kind === "image" && <img className="w-full border-t" alt={label + " · " + file.path} src={preview.content} onError={() => { setPreview(undefined); setError("Image could not be displayed."); }} />}
    </div>
  );
}

const ReviewBody = memo(function ReviewBody({ data, section, id, artifact }: { data: ThreadReview; section: Section; id: string; artifact?: LoadArtifact }) {
  if (section === "Report") {
    return data.summary ? <Markdown text={data.summary} /> : <p>No report has been recorded for this run.</p>;
  }
  if (section === "Changes") {
    return (
      <>
        {data.files.length > 0 && (
          <details className="mb-4 rounded-xl border p-3" open={!data.diff}>
            <summary className="cursor-pointer font-medium">{data.files.length} changed {data.files.length === 1 ? "file" : "files"}</summary>
            <ul className="mt-2 space-y-1 font-mono text-xs">
              {data.files.map((file) => <li key={file}>{file}</li>)}
            </ul>
          </details>
        )}
        {data.diff ? <CodeBlock language="diff" code={data.diff} /> : <p>No text diff is available.</p>}
      </>
    );
  }
  if (section === "Verification") {
    const rows = verificationRows(data);
    if (!rows.length) return <p>No claims have been recorded for this run.</p>;
    return (
      <ol className="divide-y">
        {rows.map((claim, index) => (
          <li key={index} className="space-y-2 py-4 first:pt-0">
            <div className="flex flex-wrap items-baseline gap-2">
              <strong className={cn("rounded-md px-2 py-1 text-xs font-medium", claim.verdict === "VERIFIED" ? "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300" : "bg-amber-500/15 text-amber-900 dark:text-amber-200")}>{claim.verdict}</strong>
              <span className="font-medium">{claim.claim}</span>
              {claim.required && <span className="text-xs text-muted-foreground">Required</span>}
            </div>
            {claim.check && <pre className="rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap">{claim.check}</pre>}
            {claim.artifacts.length ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {claim.artifacts.map((file, i) => (
                  <EvidenceFile key={i} file={file} id={id} run={data.run} load={artifact} />
                ))}
              </div>
            ) : <p className="text-xs text-muted-foreground">No evidence attached.</p>}
          </li>
        ))}
      </ol>
    );
  }
  const lines = section === "Review" ? data.reviews : data.decisions;
  return lines.length ? (
    <ol className="divide-y">
      {lines.map((text, index) => <li key={index} className="py-4 first:pt-0"><Markdown text={text} /></li>)}
    </ol>
  ) : <p>{section === "Review" ? "No review has been recorded." : "No decisions have been recorded."}</p>;
});

export function ReviewDialog({ review, title }: { review: ReviewControls; title: string }) {
  const { section, data, error, loading } = review;
  const tabs = data ? sections.filter((name) => name === section || filled(data).includes(name)) : [];
  if (!useDialogMount(section !== null)) return null;
  return (
    <Dialog open={section !== null} onOpenChange={(open) => { if (!open) review.close(); }}>
      <DialogContent
        finalFocus={() => review.chip.current?.offsetWidth ? review.chip.current : true}
        className="flex h-[84vh] w-[min(60rem,94vw)] flex-col overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-xl"
      >
        <div className="flex items-center gap-2 px-5 pt-4">
          <DialogTitle className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight" title={title}>Review · {title}</DialogTitle>
          <Button size="icon-sm" variant="ghost" aria-label="Refresh review" disabled={loading} onClick={review.refresh}><IconRefresh className={cn(loading && "motion-safe:animate-spin")} /></Button>
          <DialogClose aria-label="Close review" render={<Button size="icon-sm" variant="ghost" />}><IconX /></DialogClose>
        </div>
        {tabs.length > 1 && <div className="flex flex-wrap gap-1 border-b px-4 py-3" role="group" aria-label="Review sections">
          {tabs.map((name) => (
            <Button key={name} variant="ghost" size="sm" className="rounded-lg text-muted-foreground aria-pressed:bg-teal-600/10 aria-pressed:text-teal-900 dark:aria-pressed:text-teal-200" aria-pressed={section === name} onClick={() => review.show(name)}>
              {name}
            </Button>
          ))}
        </div>}
        <div key={section} className="min-h-0 flex-1 overflow-y-auto p-5 text-sm leading-relaxed wrap-anywhere" tabIndex={0}>
          {loading ? <p role="status">Loading {section?.toLowerCase()}…</p> : error ? (
            <div role="alert" className="rounded-xl bg-red-500/10 p-4">
              <p>{error}</p>
              <Button variant="outline" className="mt-3" onClick={review.refresh}>Try again</Button>
            </div>
          ) : section && data ? (
            <>
              <p className="mb-3 text-xs text-muted-foreground">{data.scope} Results reflect saved checks. Opening the report does not rerun them.</p>
              {data.verification && <VerificationNotice snapshot={data.verification} />}
              {data.warnings.map((text, i) => <p key={i} className="mb-3 rounded-lg bg-amber-500/10 px-3 py-2 text-amber-900 dark:text-amber-200">{text}</p>)}
              <ReviewBody data={data} section={section} id={review.id} artifact={review.artifact} />
            </>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
