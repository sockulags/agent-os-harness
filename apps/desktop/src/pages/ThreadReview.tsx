import { verificationLabel, VerificationNotice, verificationRows } from "./Verification";
import { IconChevronRight, IconClipboardCheck, IconFiles, IconGitBranch, IconListCheck, IconRefresh, IconX } from "@tabler/icons-react";
import { memo, useMemo, useEffect, useRef, useState } from "react";

import { CodeBlock, Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { useDialogMount, Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { ArtifactPreview } from "@/contracts/ArtifactPreview";
import type { ReviewArtifact } from "@/contracts/ReviewArtifact";
import type { ThreadReview } from "@/contracts/ThreadReview";
import type { ThreadView } from "@/contracts/ThreadView";
import { cn } from "@/lib/utils";

export type LoadArtifact = (id: string, run: string, path: string) => Promise<ArtifactPreview>;
export type LoadReview = (id: string, includeDiff?: boolean) => Promise<ThreadReview>;

const sections = ["Report", "Changes", "Verification", "Review", "Decisions"] as const;
type Section = typeof sections[number];

interface Snapshot {
  key: string;
  includesDiff: boolean;
  data?: ThreadReview;
  error?: string;
}

/** Share one request between the narrow popover and the side panel. Streaming words never trigger a Git read. */
export function useThreadReview(view: ThreadView, load?: LoadReview, artifact?: LoadArtifact, details = true) {
  const { id } = view.meta;
  const chip = useRef<HTMLButtonElement>(null);
  const [popover, setPopover] = useState(false);
  const [dialog, setDialog] = useState<{ id: string; section: Section } | null>(null);
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const section = dialog?.id === id ? dialog.section : null;
  const key = JSON.stringify([id, view.run.run, view.run.phase, view.run.edited, view.run.planRevision, view.run.acceptance, view.run.verified, view.run.blocked?.reason, view.run.interrupted, view.turnRunning, view.turnRunning ? null : view.lastActivityAt, revision]);
  const current = snapshot?.key === key ? snapshot : null;
  const includeDiff = section === "Changes" || Boolean(current?.includesDiff);
  const visible = details || popover || section !== null;
  const needsLoad = visible && (!current || (includeDiff && !current.includesDiff));
  useEffect(() => {
    if (!load || !needsLoad) return;
    let active = true;
    const request = { key, includesDiff: includeDiff };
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
  } : null, [load, id, artifact, section, current, needsLoad, visible]);
}

export type ReviewControls = NonNullable<ReturnType<typeof useThreadReview>>;

export function ReviewLinks({ review }: { review: ReviewControls }) {
  const { data } = review;
  const status = data?.verification?.status;
  const rows = data && verificationRows(data);
  const verified = rows?.filter((claim) => claim.verdict === "VERIFIED").length;
  const links = [
    ["Changes", IconFiles, data && `${data.files.length} ${data.files.length === 1 ? "file" : "files"}`],
    ["Verification", IconListCheck, status ? verificationLabel[status] : rows && (rows.length ? `${verified}/${rows.length} passed` : "No claims")],
    ["Review", IconClipboardCheck, data?.reviews.length],
    ["Decisions", IconGitBranch, data?.decisions.length],
  ] as const;
  return (
    <div className="mt-1 grid grid-cols-2 border-t pt-2">
      <p className="col-span-full px-2.5 py-1 font-medium text-muted-foreground">Last snapshot</p>
      {links.map(([name, Icon, count]) => (
        <button key={name} type="button" className={cn(
          "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-foreground/5",
          (name === "Changes" || name === "Verification") && "col-span-full",
        )} onClick={() => review.show(name)}>
          <Icon className="size-3.5 text-muted-foreground" />
          {name}
          <span className={cn("ml-auto text-xs text-muted-foreground tabular-nums", name === "Verification" && (status ? status !== "current" : verified !== rows?.length) && "rounded-md bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-900 dark:text-amber-200")}>{count}</span>
          {(name === "Changes" || name === "Verification") && <IconChevronRight className="size-3 text-muted-foreground" />}
        </button>
      ))}
      <div className="col-span-full mt-1 flex items-center gap-1">
        <Button size="sm" variant="secondary" className={cn("grow rounded-lg text-xs", review.error ? "text-destructive" : data?.warnings.length && "text-amber-800 dark:text-amber-300")} onClick={() => review.show("Report")}>
          {review.error ? "Review unavailable" : data?.warnings.length ? "Open report with warnings" : "Open report"}
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Refresh review" title="Refresh review" disabled={review.loading} onClick={review.refresh}>
          <IconRefresh className={cn("size-3.5", review.loading && "motion-safe:animate-spin")} />
        </Button>
      </div>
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
        <div className="flex flex-wrap gap-1 border-b px-4 py-3" role="group" aria-label="Review sections">
          {sections.map((name) => (
            <Button key={name} variant="ghost" size="sm" className="rounded-lg text-muted-foreground aria-pressed:bg-teal-600/10 aria-pressed:text-teal-900 dark:aria-pressed:text-teal-200" aria-pressed={section === name} onClick={() => review.show(name)}>
              {name}
            </Button>
          ))}
        </div>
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
