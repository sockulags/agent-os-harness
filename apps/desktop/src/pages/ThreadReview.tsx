import { backgroundCount, running } from "./runStatus";
import { hasOpenQuestion } from "./work-status";
import { ReviewChanges, type ChangesApi } from "./ReviewChanges";
import { verificationLabel, VerificationNotice, verificationRows } from "./Verification";
import { IconAlertTriangle, IconChevronRight, IconFiles, IconListCheck, IconRefresh, IconX } from "@tabler/icons-react";
import { memo, useMemo, useEffect, useRef, useState } from "react";

import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { useDialogMount, Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { ArtifactPreview } from "@/contracts/ArtifactPreview";
import type { ReviewArtifact } from "@/contracts/ReviewArtifact";
import type { ThreadReview } from "@/contracts/ThreadReview";
import type { VerificationStatus } from "@/contracts/VerificationStatus";
import type { ThreadView } from "@/contracts/ThreadView";
import { asksForProof } from "@/lib/skills";
import { cn, message } from "@/lib/utils";

export type LoadArtifact = (id: string, run: string, path: string) => Promise<ArtifactPreview>;
export type LoadReview = (id: string) => Promise<ThreadReview>;

const sections = ["Report", "Changes", "Verification", "Review", "Decisions"] as const;
type Section = typeof sections[number];

interface Snapshot {
  id: string;
  key: string;
  data?: ThreadReview;
  error?: string;
}

/** The sections that have something in them, the most useful first. */
function filled(data: ThreadReview): Section[] {
  const has: Record<Section, boolean> = {
    // With changes they stand over the files, so there is one page to read.
    Report: Boolean(data.summary) && !data.files.length,
    Verification: verificationRows(data).length > 0 || Boolean(data.verification),
    Review: data.reviews.length > 0,
    Decisions: data.decisions.length > 0 && !data.files.length,
    Changes: data.files.length > 0,
  };
  return (["Changes", "Report", "Verification", "Review", "Decisions"] as const).filter((name) => has[name]);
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
  const onlyChanges = Boolean(known && reviewRows(known, asked).every(({ name }) => name === "Changes"));
  const visible = details || popover || section !== null;
  const needsLoad = visible && !current;
  useEffect(() => {
    if (!load || !needsLoad) return;
    let active = true;
    const request = { id, key };
    load(id).then(
      (data) => { if (active) setSnapshot({ ...request, data }); },
      (error: unknown) => { if (active) setSnapshot({ ...request, error: message(error) }); },
    );
    return () => { active = false; };
  }, [id, key, needsLoad, load]);

  return useMemo(() => load ? {
    chip,
    setPopover,
    visible,
    asked,
    hasRows,
    onlyChanges,
    id,
    artifact,
    section,
    revision: key,
    busy: view.turnRunning || backgroundCount(view) > 0,
    asks: hasOpenQuestion(view.items),
    data: current?.data,
    error: current?.error,
    loading: needsLoad,
    show: (next: Section) => {
      if (!section) setRevision((value) => value + 1);
      setDialog({ id, section: next });
    },
    close: () => setDialog(null),
    refresh: () => setRevision((value) => value + 1),
  } : null, [load, id, artifact, section, key, view, current, needsLoad, visible, asked, hasRows, onlyChanges]);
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
    links.unshift({ name: "Checks", section: "Verification", Icon: IconListCheck, warn: open,
      note: status && status !== "current" ? SHORT[status] ?? verificationLabel[status] : `${confirmed}/${rows.length} confirmed` });
  }
  return links;
}

/** Beside the word Checks. */
const SHORT: Partial<Record<VerificationStatus, string>> = { blocked: "Not finished", failed: "Failed", stale: "Out of date", unconfirmed: "Uncertain", closed: "Not finished" };

const UNDONE: Partial<Record<VerificationStatus, string>> = {
  blocked: "The checks are not finished",
  failed: "A check failed",
  stale: "Something changed after the checks",
  unconfirmed: "The checks may be out of date",
  interrupted: "The checks were interrupted",
  closed: "Closed before everything was checked",
};

interface Open { view: ThreadView; review: ReviewControls | null }

/** What is not done before the user allows something: a check that says no, and who still works. */
export function unfinished(view: ThreadView, review: ReviewControls | null): string | null {
  const status = review?.data?.verification?.status;
  const failing = view.repeatedFailure;
  const open = [failing && `${failing.title} failed ${failing.count} times in a row`, status && UNDONE[status], running(view)].filter(Boolean);
  return open.length ? `${open.join(". ")}.` : null;
}

export function Unfinished({ view, review, showWorker }: Open & { showWorker?(worker: string): void }) {
  const worker = view.repeatedFailure?.worker;
  return (
    <div className="flex flex-wrap content-start max-sm:min-h-10 items-start gap-x-2 gap-y-1 text-sm">
      <IconAlertTriangle className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden />
      <span className="min-w-0 flex-1 basis-40 wrap-anywhere max-sm:basis-[calc(100%-2rem)] sm:max-w-fit">{unfinished(view, review)}</span>
      {worker && showWorker && <button type="button" className="ml-6 basis-full text-left font-medium underline underline-offset-2 pointer-coarse:min-h-10" onClick={() => showWorker(worker)}>See what it did</button>}
    </div>
  );
}

/** What there is to look at before the user allows something. It comes late, so it stands last, where it moves nothing. */
export function SeeWork({ review }: { review: ReviewControls }) {
  const files = review.data?.files.length ?? 0;
  if (!files && !review.data?.verification?.status) return null;
  return <Button variant="ghost" size="xs" className="ml-auto" onClick={() => review.show(files ? "Changes" : "Verification")}>{files ? `See ${files} changed ${files === 1 ? "file" : "files"}` : "See checks"}</Button>;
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
    <div className="mt-1.5 flex flex-col border-t pt-1.5">
      {links.map(({ name, section, Icon, note, warn }) => (
        <button key={name} type="button" className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 pointer-coarse:min-h-11 text-left text-[0.8125rem] transition-colors hover:bg-foreground/5" onClick={() => review.show(section)}>
          <Icon className="-mx-px size-3.5 text-muted-foreground" />
          {name}
          <span className={cn("ml-auto text-xs text-muted-foreground", warn && "font-medium text-foreground")}>{note}</span>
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
      setError("This evidence could not be read.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      setPreview(await load(id, run, file.path));
    } catch (failure) {
      setError(message(failure));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border">
      <button type="button" className="flex w-full flex-wrap items-baseline gap-2 p-3 text-left hover:bg-muted" aria-expanded={!!preview} disabled={loading} onClick={() => void toggle()}>
        <span className="text-xs font-medium">{label}</span>
        <span className="min-w-0 truncate text-xs text-muted-foreground" title={file.path}>{file.path.split(/[\\/]/).at(-1)}</span>
        <span className="ml-auto text-xs text-primary">{loading ? "Loading…" : preview ? "Hide" : error ? "Try again" : "View"}</span>
      </button>
      {error && <p role="alert" className="px-3 pb-3 text-xs text-destructive">{error}</p>}
      {preview?.kind === "text" && <pre className="max-h-80 overflow-auto border-t bg-muted/40 p-3 text-xs whitespace-pre-wrap">{preview.content}</pre>}
      {preview?.kind === "image" && <img className="w-full border-t" alt={label + " · " + file.path} src={preview.content} onError={() => { setPreview(undefined); setError("Image could not be displayed."); }} />}
    </div>
  );
}

/** What a check said, in words. */
const verdictWords: Record<string, string> = { VERIFIED: "Confirmed", INCONCLUSIVE: "Could not be confirmed", FAILED: "Failed", Missing: "Not checked" };

const ReviewBody = memo(function ReviewBody({ data, section, id, artifact }: { data: ThreadReview; section: Section; id: string; artifact?: LoadArtifact }) {
  if (section === "Changes") {
    return data.files.length ? (
      <ul className="divide-y font-mono text-xs">{data.files.map((file) => <li className="py-2" key={file}>{file}</li>)}</ul>
    ) : <p>No changes were reported in the working copy.</p>;
  }
  if (section === "Report") {
    return data.summary ? <Markdown text={data.summary} /> : <p>This work has no report.</p>;
  }
  if (section === "Verification") {
    const rows = verificationRows(data);
    if (!rows.length) return <p>This work has no checked points.</p>;
    return (
      <ol className="divide-y">
        {rows.map((claim, index) => (
          <li key={index} className="space-y-2 py-4 first:pt-0">
            <div className="flex flex-wrap items-baseline gap-2">
              <strong className={cn("rounded-md px-2 py-1 text-xs font-medium", claim.verdict === "VERIFIED" ? "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300" : /^FAIL/i.test(claim.verdict) ? "bg-red-500/10 text-red-700 dark:text-red-300" : claim.verdict === "Passed, says the agent" ? "bg-foreground/8 text-muted-foreground" : "bg-foreground/8")}>{claim.verdict !== "VERIFIED" && claim.verdict !== "Passed, says the agent" && <IconAlertTriangle className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />}{verdictWords[claim.verdict] ?? claim.verdict}</strong>
              <span className="font-medium max-sm:basis-full">{claim.claim}</span>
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
  ) : <p>{section === "Review" ? "This work has no review." : "This work has no decisions."}</p>;
});

export function ReviewDialog({ review, title, api, send }: { review: ReviewControls; title: string; api?: ChangesApi; send?(text: string): Promise<boolean> }) {
  const { section, data, error, loading } = review;
  const tabs = data ? sections.filter((name) => name === section || filled(data).includes(name)) : [];
  if (!useDialogMount(section !== null)) return null;
  return (
    <Dialog open={section !== null} onOpenChange={(open) => { if (!open) review.close(); }}>
      <DialogContent
        finalFocus={() => review.chip.current?.offsetWidth ? review.chip.current : true}
        className="flex h-[min(88vh,52rem)] w-[min(68rem,96vw)] flex-col overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-xl max-sm:h-dvh max-sm:max-h-dvh max-sm:w-full max-sm:rounded-none max-sm:border-0"
      >
        <div className="flex items-center gap-2 px-5 pt-4">
          <DialogTitle className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight" title={title}>Review<span className="max-sm:hidden"> · {title}</span></DialogTitle>
          <Button size="icon-sm" variant="ghost" aria-label="Refresh review" disabled={loading} onClick={review.refresh}><IconRefresh className={cn(loading && "motion-safe:animate-spin")} /></Button>
          <DialogClose aria-label="Close review" render={<Button size="icon-sm" variant="ghost" />}><IconX /></DialogClose>
        </div>
        {tabs.length > 1 && <div className="thin-scrollbar flex gap-1 overflow-x-auto border-b px-4 py-3 max-sm:gap-0 max-sm:px-2.5 max-sm:py-2" role="group" aria-label="Review sections">
          {tabs.map((name) => (
            <Button key={name} variant="ghost" size="sm" className="shrink-0 rounded-lg text-muted-foreground max-sm:px-2.5 aria-pressed:bg-teal-600/10 aria-pressed:text-teal-900 dark:aria-pressed:text-teal-200" aria-pressed={section === name} onClick={() => review.show(name)}>
              {name === "Verification" ? "Checks" : name}
            </Button>
          ))}
        </div>}
        <div key={section} className="min-h-0 flex-1 overflow-y-auto p-5 text-sm leading-relaxed wrap-anywhere" tabIndex={0}>
          {section === "Changes" && data && (data.summary || data.decisions.length > 0) && <div className="mb-4 flex flex-col gap-2 text-[0.9375rem]">
            {data.summary && <Markdown text={data.summary} />}
            {data.decisions.length > 0 && <details className="text-sm"><summary className="w-fit cursor-pointer text-muted-foreground pointer-coarse:min-h-10">{data.decisions.length === 1 ? "1 decision the agent made" : `${data.decisions.length} decisions the agent made`}</summary><ReviewBody data={data} section="Decisions" id={review.id} /></details>}
          </div>}
          {section === "Changes" && api?.threadChanges && api.filePatch && send ? (
            <ReviewChanges key={review.id} id={review.id} api={api} busy={review.busy} onAnswer={review.asks ? review.close : undefined} revision={review.revision} send={send} />
          ) : loading ? <p role="status">Loading {section?.toLowerCase()}…</p> : error ? (
            <div role="alert" className="rounded-xl bg-red-500/10 p-4">
              <p>{error}</p>
              <Button variant="outline" className="mt-3" onClick={review.refresh}>Try again</Button>
            </div>
          ) : section && data ? (
            <>
              {section === "Report" && <div className="mb-4 text-[0.9375rem]"><ReviewBody data={data} section={section} id={review.id} artifact={review.artifact} /></div>}
              {/* Said once, on the page with the points that it is about. */}
              {data.verification && section === (tabs.includes("Verification") ? "Verification" : tabs[0]) && <VerificationNotice snapshot={data.verification} onAnswer={review.asks ? review.close : undefined} />}
              {data.warnings.map((text, i) => <p key={i} className="mb-3 rounded-lg bg-foreground/[0.05] px-3 py-2">{text}</p>)}
              {section !== "Report" && <ReviewBody data={data} section={section} id={review.id} artifact={review.artifact} />}
            </>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
