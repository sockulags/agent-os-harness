import { IconX } from "@tabler/icons-react";
import { useState } from "react";

import { ErrorText, fieldClass, selectClass } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { MainAgentChoice } from "@/contracts/MainAgentChoice";
import type { Project } from "@/contracts/Project";
import type { ProjectDraft } from "@/contracts/ProjectDraft";
import type { Trust } from "@/contracts/Trust";
import { cn, message } from "@/lib/utils";
import { AgentPicker } from "../AgentPicker";
import { lastLevels, offeredLevel } from "../lastLevels";
import { TRUST, TRUST_LABEL, TRUST_ORDER } from "../trust";

interface Props {
  choices: MainAgentChoice[];
  defaultTrust: Trust;
  create(draft: ProjectDraft): Promise<Project>;
  onCreated(project: Project): void;
  onClose(): void;
}

/** Asks for as little as possible. The chat can add the repositories itself. */
export function NewProject({ choices, defaultTrust, create, onCreated, onClose }: Props) {
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [picked, setPicked] = useState<{ provider: string; model: string } | null>(null);
  const [trust, setTrust] = useState(defaultTrust);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offered = choices.filter((choice) => choice.installed);
  const agent = offered.find((choice) => choice.provider === picked?.provider) ?? offered.find((choice) => choice.available) ?? null;
  const model = picked?.model ?? "";

  const save = async () => {
    if (!agent) return;
    setBusy(true);
    setError(null);
    try {
      onCreated(await create({
        name: name.trim(), about: about.trim(), provider: agent.provider,
        choice: { model: model || null, thoughtLevel: offeredLevel(agent, lastLevels()), trust },
      }));
    } catch (failure) {
      setError(message(failure));
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[90vh] w-[min(32rem,94vw)] flex-col overflow-y-auto rounded-2xl border bg-popover p-5 text-popover-foreground shadow-xl">
        <div className="mb-1 flex items-center justify-between">
          <DialogTitle className="text-base">New project</DialogTitle>
          <DialogClose aria-label="Close" render={<Button size="icon-sm" variant="ghost" />}><IconX /></DialogClose>
        </div>
        <p className="mb-4 text-sm text-muted-foreground">You talk with one agent. It starts the threads and tells you what matters.</p>
        <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <label className={fieldClass}>Name
            <Input autoFocus value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className={fieldClass}>What it is about
            <Textarea className="min-h-20 text-sm font-normal" value={about} placeholder="Optional. For example: the shop, its API and the app" onChange={(event) => setAbout(event.target.value)} />
          </label>
          <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
            <div className={fieldClass}>Agent
              <span className="flex *:h-8 *:rounded-2xl *:px-3"><AgentPicker agents={offered} chosen={agent} model={model} onPick={(provider, model) => setPicked({ provider, model })} /></span>
            </div>
            <label className={fieldClass}>Permissions
              <select className={cn(selectClass, "h-8! rounded-2xl! text-xs! font-normal")} value={trust} title={TRUST[trust]}
                onChange={(event) => setTrust(TRUST_ORDER.find((value) => value === event.target.value) ?? trust)}>
                {TRUST_ORDER.map((value) => <option key={value} value={value}>{TRUST_LABEL[value]}</option>)}
              </select>
            </label>
          </div>
          {!agent?.available && <p className="text-sm text-muted-foreground">{agent ? `This agent is not ready: ${agent.reason}` : "No agent is ready yet. Check Providers in Settings."}</p>}
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex justify-end">
            <Button type="submit" disabled={busy || !name.trim() || !agent?.available}>{busy ? "Creating…" : "Create project"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
