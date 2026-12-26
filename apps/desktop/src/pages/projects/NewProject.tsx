import { IconX } from "@tabler/icons-react";
import { useState } from "react";

import { ErrorText, fieldClass } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { MainAgentChoice } from "@/contracts/MainAgentChoice";
import type { Project } from "@/contracts/Project";
import type { ProjectDraft } from "@/contracts/ProjectDraft";
import type { Trust } from "@/contracts/Trust";
import { message } from "@/lib/utils";
import { isPath } from "./parts";
import { ModelChoices, modelName } from "../AgentPicker";
import { lastLevels, offeredLevel, rememberLevel } from "../lastLevels";
import { SetupMenu } from "../SetupMenu";

/** The button looks like the fields above it. */
const CONTROL = "@container/composer flex w-full *:h-8! *:flex-1 *:justify-start *:rounded-[10px] *:border-0 *:bg-input/50! *:px-3 *:text-sm *:text-foreground [&_svg:last-child]:ml-auto pointer-coarse:*:h-10!";

interface Props {
  choices: MainAgentChoice[];
  defaultTrust: Trust;
  create(draft: ProjectDraft): Promise<Project>;
  addRepository?(project: string, from: { path?: string; github?: string }): Promise<void>;
  /** Folders of earlier threads, to pick from. */
  folders?: string[];
  onCreated(project: Project): void;
  onClose(): void;
}

/** Asks for as little as possible. The chat can add the repositories itself. */
export function NewProject({ choices, defaultTrust, create, addRepository, folders = [], onCreated, onClose }: Props) {
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [repository, setRepository] = useState("");
  /** Made, but its repository could not be added. */
  const [made, setMade] = useState<Project | null>(null);
  const [picked, setPicked] = useState<{ provider: string; model: string } | null>(null);
  const [trust, setTrust] = useState(defaultTrust);
  const [levels, setLevels] = useState(lastLevels);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offered = choices.filter((choice) => choice.installed);
  const agent = offered.find((choice) => choice.provider === picked?.provider) ?? offered.find((choice) => choice.available) ?? null;
  const model = picked?.model ?? "";
  const level = offeredLevel(agent, levels);

  const save = async () => {
    if (!agent) return;
    setBusy(true);
    setError(null);
    try {
      const project = made ?? await create({
        name: name.trim(), about: about.trim(), provider: agent.provider,
        choice: { model: model || null, thoughtLevel: level, trust },
      });
      setMade(project);
      const typed = repository.trim();
      if (typed) await addRepository?.(project.id, isPath(typed) ? { path: typed } : { github: typed });
      onCreated(project);
    } catch (failure) {
      setError(message(failure));
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[90vh] w-[min(32rem,94vw)] flex-col overflow-y-auto rounded-2xl border bg-popover p-5 max-sm:p-4 text-popover-foreground shadow-xl">
        <div className="mb-1 flex items-center justify-between">
          <DialogTitle className="text-base">New project</DialogTitle>
          <DialogClose aria-label="Close" render={<Button size="icon-sm" variant="ghost" className="-mr-2 pointer-coarse:-mr-3 pointer-coarse:size-10" />}><IconX /></DialogClose>
        </div>
        <p className="mb-4 text-sm text-muted-foreground max-sm:mb-3">You talk with one agent. It starts the threads and tells you what matters.</p>
        <form className="flex flex-col gap-4 max-sm:gap-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <label className={fieldClass}>Name
            <Input autoFocus className="font-normal" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className={fieldClass}>What it is about (optional)
            <Textarea className="min-h-20 font-normal max-sm:min-h-14" value={about} placeholder="For example: the shop, its API and the app" onChange={(event) => setAbout(event.target.value)} />
          </label>
          {addRepository && <label className={fieldClass}>Repository (optional)
            <Input className="font-normal [&::-webkit-calendar-picker-indicator]:hidden!" list="project-folders" value={repository} placeholder="owner/name or a folder" onChange={(event) => setRepository(event.target.value)} />
            <datalist id="project-folders">{folders.map((path) => <option key={path} value={path} />)}</datalist>
          </label>}
          <div className={fieldClass}>Agent
            <span className={CONTROL}>
              <SetupMenu provider={agent?.provider ?? null} model={modelName(agent, model)} choice={agent?.available ? agent : null} level={level} trust={trust} onTrust={setTrust}
                onLevel={(picked) => { if (agent) setLevels(rememberLevel(agent.provider, picked)); }}>
                <ModelChoices agents={offered} chosen={agent} model={model} onPick={(provider, model) => setPicked({ provider, model })} />
              </SetupMenu>
            </span>
          </div>
          {!agent?.available && <p className="text-sm text-muted-foreground">{agent ? `This agent is not ready: ${agent.reason}` : "No agent is ready yet. Check Providers in Settings."}</p>}
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex justify-end gap-2 max-sm:*:flex-1">
            {made && <Button type="button" variant="ghost" disabled={busy} onClick={() => onCreated(made)}>Open without it</Button>}
            <Button type="submit" disabled={busy || !name.trim() || !agent?.available}>{busy ? "Creating…" : made ? "Try again" : "Create project"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
