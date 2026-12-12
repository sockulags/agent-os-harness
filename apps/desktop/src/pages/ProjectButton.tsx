import { IconFolder, IconFolderOpen, IconRoute, IconX } from "@tabler/icons-react";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import type { Api } from "@/api";
import type { ProjectContext } from "@/contracts/ProjectContext";
import type { Role } from "@/contracts/Role";
import type { ThreadMeta } from "@/contracts/ThreadMeta";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { providerName } from "@/lib/utils";

export type ProjectApi = Pick<Api, "projectContext" | "overrideRoute" | "openThreadFolder">;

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
        {data.routes.map(({ role, assignment, overrideProvider, reason }) => (
          <div className="flex items-center justify-between gap-3 py-2.5" key={role}>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="font-medium capitalize">{role}</span>
                {assignment
                  ? <span className="break-all text-xs text-muted-foreground">{providerName(assignment.provider)}{assignment.model && " · " + assignment.model}</span>
                  : <span className="text-xs text-destructive">Unavailable</span>}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{reason}</p>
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
