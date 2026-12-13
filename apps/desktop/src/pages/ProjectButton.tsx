import { IconFolder, IconFolderOpen, IconRoute, IconX } from "@tabler/icons-react";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { WorkQueue } from "./WorkQueue";
import { Checkpoints } from "./Checkpoints";
import type { Api } from "@/api";
import type { ProjectMemory } from "@/contracts/ProjectMemory";
import type { ProjectContext } from "@/contracts/ProjectContext";
import type { Role } from "@/contracts/Role";
import type { ThreadMeta } from "@/contracts/ThreadMeta";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { providerName } from "@/lib/utils";

export type ProjectApi = Pick<Api, "workQueue" | "checkpoints" | "projectMemory" | "projectContext" | "overrideRoute" | "openThreadFolder">;

const Routing = createContext<{
  load: () => Promise<ProjectContext>;
  changed: () => void;
} | null>(null);

export function ProjectRouting({ id, api, children }: { id: string; api?: ProjectApi; children: ReactNode }) {
  const [revision, setRevision] = useState(0);
  const fetchContext = api?.projectContext;
  const value = useMemo(() => fetchContext ? {
    load: () => fetchContext(id),
    changed: () => setRevision((value) => value + 1),
  } : null, [fetchContext, id, revision]);
  return <Routing.Provider value={value}>{children}</Routing.Provider>;
}

export function PlanRouting({ revise }: { revise: (message: string) => void }) {
  const source = useContext(Routing);
  const [snapshot, setSnapshot] = useState<{ source: typeof source; data: ProjectContext | null }>();
  useEffect(() => {
    if (!source) return;
    let active = true;
    void source.load().then(
      (data) => { if (active) setSnapshot({ source, data }); },
      () => { if (active) setSnapshot({ source, data: null }); },
    );
    return () => { active = false; };
  }, [source]);
  if (!source) return null;
  if (snapshot?.source !== source) return <p role="status" className="text-xs text-muted-foreground">Checking worker assignments…</p>;
  const routes = snapshot.data?.routes ?? [];
  const pinned = routes.flatMap(({ role, overrideProvider }) => overrideProvider ? [providerName(role) + " → " + providerName(overrideProvider)] : []);
  const assignments = routes.map(({ role, assignment }) => providerName(role) + " · " + (assignment ? providerName(assignment.provider) : "Unavailable"));
  return (
    <section aria-label="Assignments for new workers" className="space-y-1.5 rounded-xl bg-muted/60 px-3 py-2 text-xs">
      <p className="font-medium">New workers</p>
      <p className="text-muted-foreground [overflow-wrap:anywhere]">{assignments.join(" / ") || "Could not check the current assignments."}</p>
      {pinned.length > 0 && (
        <p role="status" className="text-amber-800 dark:text-amber-300">
          Session overrides take priority over the proposal: {pinned.join(", ")}.
        </p>
      )}
      <p className="text-muted-foreground">Existing workers keep their providers.</p>
      <Button variant="outline" size="xs" onClick={() => revise(`Revise the plan before starting. Confirm which providers will take the remaining work and account for these current assignments: ${assignments.join(", ") || "recheck the routes"}.`)}>
        Request revised plan
      </Button>
    </section>
  );
}

function RouteDetails({
  data, change, saving,
}: {
  data: ProjectContext;
  change: (role: Role, provider: string | null) => void;
  saving: boolean;
}) {
  const allowed = data.allowedProviders;
  return (
    <section aria-label="Worker routing" className="space-y-2">
      <h3 className="font-heading text-sm font-semibold">Worker routing</h3>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {allowed === null
          ? "No provider list. Workers use the configured role or the main provider."
          : allowed.length
            ? <>Allowed in order: <span className="text-foreground">{allowed.map(providerName).join(", ")}.</span></>
            : "No providers are allowed in this project."}{" "}
        {data.canOverride
          ? "A selection applies to new workers in this session. Running workers keep their assignment."
          : "Open the session to choose providers."}
      </p>
      <div className="divide-y divide-border">
        {data.routes.map(({ role, assignment, overrideProvider, reason, recommendation }) => (
          <div className="flex items-center justify-between gap-3 py-2.5" key={role}>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="font-medium capitalize">{role}</span>
                {assignment
                  ? <span className="break-all text-xs text-muted-foreground">{providerName(assignment.provider)}{assignment.model && " · " + assignment.model}</span>
                  : <span className="text-xs text-destructive">Unavailable</span>}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{reason}</p>
              {recommendation && (
                <p className="mt-1 break-words rounded-lg bg-muted/60 p-2 text-xs">
                  Suggested for this role · {recommendation.model} completed {recommendation.completed} of {recommendation.attempts} tasks, compared with {recommendation.alternative} at {recommendation.otherCompleted} of {recommendation.otherAttempts}. Based on project history. Selection unchanged.
                </p>
              )}
            </div>
            {data.canOverride && (
              <select
                className="h-8 w-[min(8.5rem,32vw)] shrink-0 rounded-lg border border-border bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Provider for ${role}`}
                value={overrideProvider ?? ""}
                onChange={(event) => change(role, event.currentTarget.value || null)}
                disabled={saving || (!overrideProvider && !data.availableProviders.length)}
              >
                <option value="">Automatic</option>
                {overrideProvider && !data.availableProviders.includes(overrideProvider) && (
                  <option value={overrideProvider} disabled>{providerName(overrideProvider)} (offline)</option>
                )}
                {data.availableProviders.map((id) => <option key={id} value={id}>{providerName(id)}</option>)}
              </select>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function ProjectNotes({ data }: { data: ProjectContext }) {
  const checks = Object.entries(data.checks);
  const files = Object.entries(data.guidance);
  return (
    <section aria-label="Project guidance" className="space-y-2 border-t border-border pt-4">
      <h3 className="font-heading text-sm font-semibold">Checks &amp; guidance</h3>
      {checks.map(([name, command]) => (
        <div key={name} className="flex flex-wrap gap-x-3 break-all rounded-lg bg-muted/60 px-3 py-2 text-xs">
          <span className="font-medium">{name}</span>
          <code className="text-muted-foreground">{command}</code>
        </div>
      ))}
      {files.map(([name, instructions]) => (
        <details key={name} className="rounded-lg bg-muted/60 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-mono">{name}</summary>
          <pre className="mt-2 whitespace-pre-wrap font-sans leading-relaxed [overflow-wrap:anywhere]">{instructions}</pre>
        </details>
      ))}
      {!checks.length && !files.length && (
        <p className="text-xs text-muted-foreground">No checks or project instructions found.</p>
      )}
    </section>
  );
}

function ProjectDecisions({ id, memory }: { id: string; memory: NonNullable<Api["projectMemory"]> }) {
  const [data, setData] = useState<ProjectMemory>();
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    memory(id, null).then(
      result => { if (current) setData(result); },
      reason => { if (current) setError(String(reason)); },
    );
    return () => { current = false; };
  }, [id, memory]);

  async function save(index: number | null, text: string | null) {
    if (!data || saving) return;
    setSaving(true);
    setError("");
    try {
      setData(await memory(id, { revision: data.revision, index, text }));
      setDraft("");
      setEditing(null);
      setRemoving(null);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Project memory" className="space-y-2 border-t pt-4 text-sm">
      <h3 className="font-medium">Project memory</h3>
      <p className="text-xs text-muted-foreground">Approved decisions go to the main agent on its next turn in this folder, including after a provider change.</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {data && (
        <fieldset disabled={saving} className="min-w-0 space-y-3">
          {!data.entries.length && <p className="text-xs text-muted-foreground">No approved decisions yet.</p>}
          {data.entries.map((entry, index) => (
            <div key={index} className="space-y-1 rounded-xl bg-muted/50 p-3">
              <p className="whitespace-pre-wrap break-words">{entry.text}</p>
              <p className="break-all text-xs text-muted-foreground">{entry.date.slice(0, 10)} · {entry.source}</p>
              <div className="flex flex-wrap gap-2">
                {removing === index ? (
                  <>
                    <Button size="xs" variant="destructive" onClick={() => void save(index, null)}>Confirm removal</Button>
                    <Button size="xs" variant="ghost" onClick={() => setRemoving(null)}>Cancel</Button>
                  </>
                ) : (
                  <>
                    <Button size="xs" variant="outline" disabled={!!draft || editing !== null} onClick={() => { setEditing(index); setDraft(entry.text); setRemoving(null); }}>Edit decision</Button>
                    <Button size="xs" variant="ghost" disabled={!!draft || editing !== null} onClick={() => setRemoving(index)}>Remove decision</Button>
                  </>
                )}
              </div>
            </div>
          ))}
          <textarea aria-label="Project decision" disabled={removing !== null} className="block w-full resize-y rounded-xl border p-3 text-sm" placeholder="What should future agents remember?" value={draft} onChange={event => setDraft(event.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" disabled={!draft.trim()} onClick={() => void save(editing, draft.trim())}>Approve and save</Button>
            {editing !== null && <Button size="sm" variant="ghost" onClick={() => { setEditing(null); setDraft(""); }}>Cancel edit</Button>}
          </div>
        </fieldset>
      )}
    </section>
  );
}

export function ProjectButton({ api, meta }: { api: ProjectApi; meta: ThreadMeta }) {
  const routing = useContext(Routing);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ProjectContext | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const name = meta.project?.split(/[\\/]/).filter(Boolean).at(-1) || meta.project;
  const title = name ? `Project · ${name}` : "Worker routing";

  async function load() {
    if (!api.projectContext) return;
    setError("");
    try {
      setData(await api.projectContext(meta.id));
    } catch (reason) {
      setError(String(reason));
    }
  }

  async function change(role: Role, provider: string | null) {
    if (!api.overrideRoute) return;
    setSaving(true);
    try {
      await api.overrideRoute(meta.id, role, provider);
      routing?.changed();
      await load();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        variant="ghost" size="xs" title={title} aria-label={title} aria-haspopup="dialog"
        className="max-w-36 text-muted-foreground"
        onClick={() => { setOpen(true); setData(null); void load(); }}
      >
        {name ? <IconFolder /> : <IconRoute />}
        <span className="hidden truncate @min-[44rem]:inline">{name || "Routing"}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[88vh] w-[min(34rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-border bg-background text-foreground shadow-xl">
          <div className="flex items-center gap-2 border-b border-border px-5 py-4">
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate">{title}</DialogTitle>
              {meta.project && <p className="truncate text-xs text-muted-foreground" title={meta.project}>{meta.project}</p>}
            </div>
            {meta.project && (
              <Button variant="ghost" size="icon-sm" aria-label="Open project folder" title="Open project folder"
                onClick={() => void api.openThreadFolder(meta.id).catch((reason: unknown) => setError(String(reason)))}>
                <IconFolderOpen />
              </Button>
            )}
            <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label="Close project context" />}><IconX /></DialogClose>
          </div>
          <div className="min-h-0 space-y-4 overflow-y-auto px-5 py-4">
            <p className="text-sm">
              <span className="mr-2 text-muted-foreground">Main agent</span>
              <span className="break-all font-medium">{providerName(meta.provider)}{meta.model && meta.model !== "default" && " · " + meta.model}</span>
            </p>
            {error && (
              <div className="flex items-center justify-between gap-2 text-xs text-destructive" role="alert">
                <span className="[overflow-wrap:anywhere]">{error}</span>
                <Button variant="outline" size="xs" disabled={saving} onClick={() => void load()}>Refresh</Button>
              </div>
            )}
            {!data && !error && <p role="status" className="text-sm text-muted-foreground">Reading project context…</p>}
            {data && (
              <>
                {open && meta.project && api.workQueue && <WorkQueue key={"queue-" + meta.id} id={meta.id} load={api.workQueue} />}
                {open && meta.project && api.checkpoints && <Checkpoints key={"checkpoints-" + meta.id} id={meta.id} load={api.checkpoints} />}
                {open && meta.project && api.projectMemory && <ProjectDecisions key={meta.id} id={meta.id} memory={api.projectMemory} />}
                <RouteDetails data={data} change={change} saving={saving || !api.overrideRoute} />
                {meta.project && <ProjectNotes data={data} />}
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
