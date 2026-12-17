import { useState } from "react";
import { IconGitBranch } from "@tabler/icons-react";
import { ErrorText, Panel, selectClass } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { AgentOsSource } from "../contracts/AgentOsSource";
import type { useAgentOs } from "./useAgentOs";

// Do not display credentials or query strings from a configured Git remote.
export function repositoryLabel(repo: string | null) {
  if (!repo) return "Git repository";
  try {
    const url = new URL(repo);
    if (url.host) return (url.host === "github.com" ? "" : url.host + "/") + url.pathname.replace(/^\//, "").replace(/\.git$/, "");
  } catch { /* local path or SSH shorthand */ }
  return repo.split("@").pop()?.split(/[?#]/)[0] || "Git repository";
}

type Props = {
  agentOs: ReturnType<typeof useAgentOs>;
  onUse(ref: string): Promise<void>;
};

function Source({ source, agentOs, onUse }: Props & { source: AgentOsSource }) {
  const [picked, setPicked] = useState(source.ref ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { busy, fetchVersion } = agentOs;
  const disabled = !!busy || saving;
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await onUse(picked);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };

  const changed = picked !== (source.ref ?? "");
  const needsMain = source.officialRepo && picked === "main" && !source.mainActive;
  return (
    <>
      {source.kind === "path" && (
        <p className="text-sm text-muted-foreground">Local folder <code>{source.folder}</code>, read as it is.</p>
      )}
      {source.kind === "checkout" && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
            <span>{source.officialRepo ? "sockulags/agent-os" : repositoryLabel(source.repo)}</span>
            {source.commit && <span>Commit <code title={source.commit}>{source.commit.slice(0, 12)}</code></span>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Version"
              className={`version-picker ${selectClass} max-w-72`}
              value={picked}
              disabled={disabled}
              onChange={(event) => { setPicked(event.target.value); setError(""); }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && event.currentTarget.matches(":open")) event.stopPropagation();
              }}
            >
              {source.ref === null && <option value="">default branch</option>}
              {source.ref && !source.refs.includes(source.ref) && <option value={source.ref}>{source.ref}</option>}
              {source.refs.map(ref => <option key={ref} value={ref}>{ref}</option>)}
            </select>
            {!needsMain && (changed ? (
              <Button variant="outline" disabled={disabled} onClick={save}>Use this version</Button>
            ) : (
              <Button variant="outline" disabled={disabled} onClick={() => void fetchVersion(false)}>
                {busy === "current" ? "Fetching…" : "Fetch newest"}
              </Button>
            ))}
          </div>
        </div>
      )}
      {!source.mainActive && (
        <div className={`flex flex-wrap items-center justify-between gap-3 ${source.kind === "unset" ? "" : "border-t pt-3"}`}>
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
              <IconGitBranch aria-hidden className="size-4" /> sockulags/agent-os <code className="rounded bg-muted px-1.5 text-xs">main</code>
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {source.kind === "unset" ? "Get the Work skill for new threads." : "Use Work from GitHub for new threads. Undo in History."}
            </p>
          </div>
          <Button disabled={disabled} onClick={() => void fetchVersion(true)}>
            {busy === "main" ? "Fetching main…" : "Use latest main"}
          </Button>
        </div>
      )}
      {source.kind !== "unset" && <p className="text-xs text-muted-foreground">Open threads keep their current version.</p>}
      {error && <ErrorText>{error}</ErrorText>}
    </>
  );
}

export function AgentOsVersion({ agentOs, onUse }: Props) {
  const { source, busy, notice, problem } = agentOs;
  return (
    <section aria-label="Agent OS version">
      <Panel className="gap-3" aria-busy={!!busy}>
        <h3 className="font-heading text-base font-semibold">Agent OS version</h3>
        {source ? (
          <Source key={JSON.stringify([source.kind, source.repo, source.ref, source.commit, source.mainActive])}
            source={source} agentOs={agentOs} onUse={onUse} />
        ) : !problem && <p className="text-sm text-muted-foreground">Reading…</p>}
        {notice && <p role="status" className="text-sm text-primary">{notice}</p>}
        {(problem || source?.problem) && <ErrorText>{problem || source?.problem}</ErrorText>}
        {!source && problem && <Button variant="outline" onClick={agentOs.refresh}>Retry</Button>}
      </Panel>
    </section>
  );
}
