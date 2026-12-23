import { IconFolder, IconFolderOpen, IconRoute, IconX } from "@tabler/icons-react";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { MapControl, ProjectMap } from "./ProjectMap";
import { Checkpoints } from "./Checkpoints";
import type { Api } from "@/api";
import type { ProjectMemory } from "@/contracts/ProjectMemory";
import type { ProjectContext } from "@/contracts/ProjectContext";
import type { ExtraMcpServer } from "@/contracts/ExtraMcpServer";
import type { Role } from "@/contracts/Role";
import type { ThreadMeta } from "@/contracts/ThreadMeta";
import { Button } from "@/components/ui/button";
import { useDialogMount, Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn, providerName, message } from "@/lib/utils";

export type ProjectApi = Pick<Api, "automations" | "watchPull" | "unwatchPull" | "onAutomationsChanged" | "dismissDelivery" | "gitProject" | "gitIssue" | "gitSearchIssues" | "gitCompare" | "gitDiff" | "gitMerge" | "threadChanges" | "filePatch" | "keepSeen" | "checkpoints" | "projectMap" | "projectMemory" | "projectContext" | "approveProjectServers" | "projectServersWait" | "overrideRoute" | "openThreadFolder">;

const Routing = createContext<{
  load: () => Promise<ProjectContext>;
  changed: () => void;
} | null>(null);

export function ProjectRouting({ id, api, children, project }: { project?: string | null; id: string; api?: ProjectApi; children: ReactNode }) {
  const [revision, setRevision] = useState(0);
  const fetchContext = api?.projectContext;
  const value = useMemo(() => fetchContext ? {
    load: () => fetchContext(id),
    changed: () => setRevision((value) => value + 1),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new revision is a new source, so its readers load again
  } : null, [fetchContext, id, revision]);
  return <Routing.Provider value={value}>
    <ProjectMap id={id} request={project ? api?.projectMap : undefined}>{children}</ProjectMap>
  </Routing.Provider>;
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
          Your own choices in this thread apply before the proposal: {pinned.join(", ")}.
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
          ? "Changes affect only new workers in this thread."
          : "Open the thread to choose providers."}
      </p>
      <div className="divide-y divide-border">
        {data.routes.map(({ role, assignment, overrideProvider, reason }) => (
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5 py-2.5" key={role}>
            <div className="min-w-0 flex-[1_1_10rem]">
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="font-medium capitalize">{role}</span>
                {assignment
                  ? <span className="wrap-anywhere text-xs text-teal-800 dark:text-teal-300">{providerName(assignment.provider)}{assignment.model && " · " + assignment.model}</span>
                  : <span className="text-xs text-destructive">Unavailable</span>}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{reason}</p>
            </div>
            {data.canOverride && (
              <select
                className="app-select h-8 w-32 max-w-full rounded-lg border bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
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
    <section aria-label="Project guidance" className="space-y-2">
      <h3 className="font-heading text-sm font-semibold">Checks &amp; guidance</h3>
      {checks.map(([name, command]) => (
        <div key={name} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg bg-muted/60 px-3 py-2 text-xs wrap-anywhere">
          <span className="font-medium">{name}</span>
          <code className="text-muted-foreground">{command}</code>
        </div>
      ))}
      {files.map(([name, instructions]) => (
        <details key={name} className="rounded-lg bg-muted/60 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-mono wrap-anywhere">{name}</summary>
          <pre className="mt-2 font-sans text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">{instructions}</pre>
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
      reason => { if (current) setError(message(reason)); },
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
      setError(message(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Project memory" className="space-y-2 border-t pt-4 text-sm">
      <h3 className="font-semibold">Project memory</h3>
      <p className="text-xs leading-relaxed text-muted-foreground">The main agent receives approved decisions on its next turn in this folder, even if you switch providers.</p>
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
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!draft.trim()} onClick={() => void save(editing, draft.trim())}>Approve and save</Button>
            {editing !== null && <Button size="sm" variant="ghost" onClick={() => { setEditing(null); setDraft(""); }}>Cancel edit</Button>}
          </div>
        </fieldset>
      )}
    </section>
  );
}

/** Servers a repository asks for start programs, so they wait until the user has read them. */
export function PendingServers({ servers, saving, onApprove }: { servers: ExtraMcpServer[]; saving: boolean; onApprove?: () => void }) {
  return (
    <section aria-label="MCP servers to approve" className="col-span-full space-y-2 rounded-xl border border-amber-600/30 bg-amber-500/5 p-3 text-sm">
      <h3 className="font-heading font-semibold">This project wants to add MCP servers</h3>
      <p className="text-xs text-muted-foreground">They come from .harness/settings.json in the repository and stay off until you approve them. A command runs on this computer. Any later change asks again.</p>
      <ul className="space-y-1.5">
        {servers.map((server, index) => (
          <li key={index} className="rounded-lg bg-muted/60 px-3 py-2 text-xs wrap-anywhere">
            <span className="font-medium">{server.name}</span>{" "}
            <code>{server.url ?? [server.command, ...server.args].join(" ")}</code>
            <span className="block text-muted-foreground">
              For {server.to.join(", ") || "nobody"}
              {Object.entries({ ...server.env, ...server.headers }).map(([name, value]) => ` · ${name}=${value}`)}
            </span>
          </li>
        ))}
      </ul>
      {onApprove && <Button size="sm" disabled={saving} onClick={onApprove}>Approve these servers</Button>}
      <p className="text-xs text-muted-foreground">Applies the next time the thread opens.</p>
    </section>
  );
}

export function ProjectButton({ api, meta, origin }: { api: ProjectApi; meta: ThreadMeta; origin?: string }) {
  const routing = useContext(Routing);
  const [open, setOpen] = useState(false);
  const mountDialog = useDialogMount(open);
  const [data, setData] = useState<ProjectContext | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // A cloned project's servers stay off without a word unless the closed button says so.
  const [waiting, setWaiting] = useState(false);
  const { projectServersWait } = api;
  useEffect(() => {
    if (!meta.project || !projectServersWait) return;
    let active = true;
    projectServersWait(meta.id).then(
      (wait) => { if (active) setWaiting(wait); },
      () => undefined,
    );
    return () => { active = false; };
  }, [projectServersWait, meta.id, meta.project]);
  const project = origin ?? meta.project;
  const name = project?.split(/[\\/]/).filter(Boolean).at(-1) || project;
  const title = name ? `Project · ${name}` : "Worker routing";

  async function load() {
    if (!api.projectContext) return;
    setError("");
    try {
      const next = await api.projectContext(meta.id);
      setData(next);
      setWaiting(next.pendingServers.length > 0);
    } catch (reason) {
      setError(message(reason));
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
      setError(message(reason));
    } finally {
      setSaving(false);
    }
  }

  async function approve() {
    if (!api.approveProjectServers || !data) return;
    setSaving(true);
    try {
      await api.approveProjectServers(meta.id, data.pendingServers);
      await load();
    } catch (reason) {
      setError(message(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        variant="ghost" size="xs" title={waiting ? `${title} · MCP servers wait for approval` : title}
        aria-label={waiting ? `${title} · MCP servers wait for approval` : title} aria-haspopup="dialog"
        className="max-w-36 rounded-lg bg-foreground/5 text-muted-foreground"
        onClick={() => { setOpen(true); setData(null); void load(); }}
      >
        {name ? <IconFolder /> : <IconRoute />}
        <span className="hidden truncate @min-[72rem]:inline">{name || "Routing"}</span>
        {waiting && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-amber-500" />}
      </Button>
      {mountDialog && <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className={cn(
          "flex max-h-[90vh] w-[min(36rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border bg-background text-foreground shadow-xl",
          meta.project && "min-[56rem]:w-[min(60rem,calc(100vw-3rem))]",
        )}>
          <div className="flex shrink-0 items-center gap-2 border-b bg-teal-600/5 px-4 py-3 sm:px-5">
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate">{title}</DialogTitle>
              {meta.project && <p className="truncate text-xs text-muted-foreground" title={meta.project}>{meta.project}</p>}
            </div>
            <p className="max-w-[35%] text-right text-xs">
              <span className="block text-muted-foreground">Main agent</span>
              <span className="font-medium wrap-anywhere">{providerName(meta.provider)}{meta.model && meta.model !== "default" && " · " + meta.model}</span>
            </p>
            {meta.project && (
              <Button variant="ghost" size="icon-sm" aria-label="Open project folder" title="Open project folder"
                onClick={() => void api.openThreadFolder(meta.id).catch((reason: unknown) => setError(message(reason)))}>
                <IconFolderOpen />
              </Button>
            )}
            <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label="Close project context" />}><IconX /></DialogClose>
          </div>
          <div className="min-h-0 overflow-y-auto px-4 py-4 sm:px-5">
            {error && (
              <div className="sticky -top-4 z-10 mb-3 flex items-center justify-between gap-2 border-b bg-background py-2 text-xs text-destructive" role="alert">
                <span className="[overflow-wrap:anywhere]">{error}</span>
                <Button variant="outline" size="xs" disabled={saving} onClick={() => void load()}>Refresh</Button>
              </div>
            )}
            {!data && !error && <p role="status" className="text-sm text-muted-foreground">Reading project context…</p>}
            {data && (
              <div className={cn("grid gap-5", meta.project && "min-[56rem]:grid-cols-[1.1fr_1fr]")}>
                {data.pendingServers.length > 0 && (
                  <PendingServers servers={data.pendingServers} saving={saving} onApprove={api.approveProjectServers && approve} />
                )}
                <RouteDetails data={data} change={change} saving={saving || !api.overrideRoute} />
                {meta.project && (
                  <div className="min-w-0 space-y-4 border-t pt-4 min-[56rem]:border-t-0 min-[56rem]:border-l min-[56rem]:pt-0 min-[56rem]:pl-5">
                    <MapControl />
                    <ProjectNotes data={data} />
                    {open && api.checkpoints && <Checkpoints key={"checkpoints-" + meta.id} id={meta.id} load={api.checkpoints} />}
                    {open && api.projectMemory && <ProjectDecisions key={meta.id} id={meta.id} memory={api.projectMemory} />}
                  </div>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>}
    </>
  );
}
