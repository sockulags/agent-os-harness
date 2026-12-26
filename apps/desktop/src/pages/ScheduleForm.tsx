import { useEffect, useState } from "react";

import { ErrorText, fieldClass, selectClass } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { MainAgentChoice } from "@/contracts/MainAgentChoice";
import type { ScheduleDraft } from "@/contracts/ScheduleDraft";
import type { ScheduledThread } from "@/contracts/ScheduledThread";
import type { Trust } from "@/contracts/Trust";
import { message, providerName } from "@/lib/utils";
import { levelOf } from "./SetupMenu";
import { DAYS } from "./scheduleWords";
import { TRUST, TRUST_LABEL, TRUST_ORDER } from "./trust";

interface Props {
  schedule: ScheduledThread | null;
  /** The project whose chat gets the message. The chat then decides the folder and the agent. */
  inProject?: string | null;
  choices?: MainAgentChoice[];
  projectChoices?(project: string): Promise<MainAgentChoice[]>;
  recentFolders?: string[];
  onSave(draft: ScheduleDraft): Promise<void>;
  onCancel(): void;
  onDelete?(): Promise<void>;
}

const NONE: MainAgentChoice[] = [];

export function ScheduleForm({ schedule, inProject = null, choices = NONE, projectChoices, recentFolders = [], onSave, onCancel, onDelete }: Props) {
  const [deleting, setDeleting] = useState(false);
  const [text, setText] = useState(schedule?.message ?? "");
  const [project, setProject] = useState(schedule?.project ?? "");
  const [picked, setPicked] = useState(schedule?.provider ?? "");
  const [model, setModel] = useState(schedule?.choice.model ?? "");
  const [level, setLevel] = useState(schedule?.choice.thoughtLevel ?? "");
  const [trust, setTrust] = useState<Trust>(schedule?.choice.trust ?? "standard");
  const [time, setTime] = useState(schedule?.time ?? "08:00");
  const [days, setDays] = useState(schedule?.days ?? [1, 2, 3, 4, 5]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // A project may allow fewer providers.
  const [scoped, setScoped] = useState<{ project: string; providers: MainAgentChoice[] } | null>(null);
  useEffect(() => {
    if (!project || !projectChoices) return;
    let current = true;
    projectChoices(project).then(
      (providers) => { if (current) setScoped({ project, providers }); },
      (failure: unknown) => { if (current) setError(message(failure)); },
    );
    return () => { current = false; };
  }, [project, projectChoices]);
  const offered = (project && scoped?.project === project ? scoped.providers : choices).filter((choice) => choice.available);
  // A provider that is unavailable right now stays chosen in an existing schedule.
  const provider = picked || offered[0]?.provider || "";
  const agent = offered.find((choice) => choice.provider === provider);
  const providers = [...new Set([...(provider ? [provider] : []), ...offered.map((choice) => choice.provider)])];
  const models = agent?.models ?? [];
  const levels = agent?.thoughtLevels ?? [];
  const usual = levels.find((option) => option.id === levelOf(agent, null))?.name;
  const folders = [...new Set([...(project ? [project] : []), ...recentFolders])];

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave({
        id: schedule?.id ?? null, provider, project: project || null, message: text, time, days, inProject,
        choice: { model: model || null, thoughtLevel: level || null, trust },
      });
    } catch (failure) {
      setError(message(failure));
      setSaving(false);
    }
  };

  return (
    <form className="flex flex-col gap-3 border-y border-black/[0.05] py-3 dark:border-white/[0.05]" aria-label={schedule ? "Edit schedule" : "New schedule"}
      onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <label className={fieldClass}>
        {inProject ? "What to write in the chat" : "What the thread should do"}
        <Textarea autoFocus className="max-h-60 min-h-20" value={text} onChange={(event) => setText(event.target.value)}
          placeholder={inProject ? "For example: go through the open pull requests and tell me what needs me" : "For example: go through last night’s failed tests and suggest fixes"} />
      </label>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <label className={fieldClass}>
          Time
          <Input type="time" required className="h-8 w-36" value={time} onChange={(event) => setTime(event.target.value)} />
        </label>
        <div role="group" aria-label="Days" className="flex flex-wrap gap-1 max-sm:grid max-sm:w-full max-sm:grid-cols-7 max-sm:gap-0.5 max-sm:*:px-0">
          {DAYS.map((name, index) => {
            const day = index + 1;
            const on = days.includes(day);
            return (
              <Button key={name} type="button" size="sm" variant="ghost" aria-pressed={on}
                className="text-muted-foreground aria-pressed:bg-teal-700/15 aria-pressed:text-teal-900 dark:aria-pressed:bg-teal-300/15 dark:aria-pressed:text-teal-200"
                onClick={() => setDays(on ? days.filter((other) => other !== day) : [...days, day].sort())}>{name}</Button>
            );
          })}
        </div>
      </div>
      {!inProject && <><div className="grid grid-cols-2 gap-3 @min-[40rem]:grid-cols-3">
        <label className={fieldClass}>
          Folder
          <select className={selectClass} value={project} onChange={(event) => setProject(event.target.value)}>
            <option value="">No folder</option>
            {folders.map((path) => <option key={path} value={path}>{path}</option>)}
          </select>
        </label>
        <label className={fieldClass}>
          Provider
          <select className={selectClass} value={provider} onChange={(event) => { setPicked(event.target.value); setModel(""); setLevel(""); }}>
            {providers.map((id) => <option key={id} value={id}>{providerName(id)}</option>)}
          </select>
        </label>
        <label className={fieldClass}>
          Model
          <select className={selectClass} value={model} onChange={(event) => setModel(event.target.value)}>
            <option value="">Provider default</option>
            {model && !models.some((option) => option.id === model) && <option value={model}>{model}</option>}
            {models.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        </label>
        <label className={fieldClass}>
          Effort
          <select className={selectClass} value={level} onChange={(event) => setLevel(event.target.value)}>
            <option value="">{usual ? `Default (${usual})` : "Default"}</option>
            {level && !levels.some((option) => option.id === level) && <option value={level}>{level}</option>}
            {levels.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        </label>
        <label className={fieldClass}>
          Permissions
          <select className={selectClass} value={trust} onChange={(event) => setTrust(event.target.value as Trust)}>
            {TRUST_ORDER.map((level) => <option key={level} value={level}>{TRUST_LABEL[level]}</option>)}
          </select>
        </label>
      </div>
      <p className="text-xs text-muted-foreground">{TRUST_LABEL[trust]}: {TRUST[trust].charAt(0).toLowerCase() + TRUST[trust].slice(1)}</p></>}
      {error && <ErrorText>{error}</ErrorText>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={saving || !text.trim() || !(provider || inProject) || !time || days.length === 0}>Save schedule</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        {onDelete && <Button type="button" size="sm" variant={deleting ? "destructive" : "ghost"} className="ml-auto" disabled={saving} onClick={() => {
          if (!deleting) return setDeleting(true);
          setSaving(true);
          onDelete().catch((failure: unknown) => { setError(message(failure)); setSaving(false); });
        }}>{deleting ? "Confirm delete" : "Delete schedule"}</Button>}
      </div>
    </form>
  );
}
