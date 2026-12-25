import { ComposerLine } from "./ComposerLine";
import { QuotaNotice } from "./QuotaNotice";
import type { UsageSource } from "./ProviderUsage";
import { SkillField, SkillList, SkillProblem, useSkillPicker } from "@/components/skill-picker";
import type { SkillCommand } from "@/lib/skills";
import { TRUST as TRUST_NOTE, TRUST_LABEL, TRUST_ORDER } from "./trust";
import { recoverNew, saveNew, pendingFiles, onNewCleared } from "./composeState";
import { lastLevels, offeredLevel, rememberLevel } from "./lastLevels";
import { Reasoning } from "./Reasoning";
import { IconArrowUp, IconChevronDown, IconShieldHalf } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";

import { AttachButton, DropZone, PendingFiles, type Pending } from "../components/media";
import type { MediaFile } from "../contracts/MediaFile";
import type { FolderEntry } from "../contracts/FolderEntry";
import type { FolderListing } from "../contracts/FolderListing";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ThreadChoice } from "../contracts/ThreadChoice";
import type { Trust } from "../contracts/Trust";
import { FirstRun } from "./FirstRun";
import { AgentPicker } from "./AgentPicker";
import { FolderPicker } from "./FolderPicker";
import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import { sends, touch } from "@/lib/touch";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { RAISED } from "@/lib/glass";
import { cn, message as plainMessage, providerName } from "@/lib/utils";

interface Props {
  /** No thread has been started yet. */
  first?: boolean;
  /** Something stands over the page already, so it needs no room of its own. */
  under?: boolean;
  /** Where to read how much is left of each provider's limits. */
  usage?: UsageSource;
  skills?: SkillCommand[];
  onScope?(project:string|null,provider:string): void;

  restore?: boolean;
  mediaSrc?(path: string): string;
  choices: MainAgentChoice[];
  projectChoices(project: string): Promise<MainAgentChoice[]>;
  prepareCheckout?(project: string | null): Promise<void>;
  /** Why the providers could not be read; an empty list alone means there are none. */
  choicesError?: string | null;
  /** False until the providers have answered; they are not missing before that. */
  choicesLoaded?: boolean;
  defaultTrust: Trust;
  onStart(provider: string, project: string | null, message: string, choice: ThreadChoice, attachments: MediaFile[], at?: number): void;
  saveAttachment(file: File): Promise<MediaFile>;
  error: string | null;
  onOpenProviders(): void;
  onWriting?(writing: boolean): void;
  /** Project folders of earlier threads, newest first. */
  recentFolders: string[];
  chooseProject?(): Promise<FolderEntry | null>;
  listFolders(path: string | null): Promise<FolderListing>;
}

const TRUST = TRUST_ORDER.map((value) => ({ value, label: TRUST_LABEL[value], note: TRUST_NOTE[value] }));

const chip = "font-normal data-popup-open:bg-muted";
const NO_SKILLS: SkillCommand[] = [];

/** Spec 46, 47: the start page. Pick a project, say what you need; the agent and trust sit in the composer as in a thread. */
export function NewThreadPage({ skills = NO_SKILLS, onScope, restore, mediaSrc, choices, choicesError = null, choicesLoaded = true, projectChoices, prepareCheckout, defaultTrust, onStart, saveAttachment, error, onOpenProviders, onWriting, first = false, under = false, recentFolders, listFolders, chooseProject, usage }: Props) {
  const [saved] = useState(() => restore ? recoverNew() : null);
  const [project, setProject] = useState<FolderEntry | null>(saved?.project ?? null);
  const [scope, setScope] = useState<{ path: string; source: MainAgentChoice[]; providers: MainAgentChoice[]; error?: string } | null>(null);
  const path = project?.path;
  useEffect(() => {
    if (!path) return;
    let active = true;
    projectChoices(path).then(
      (providers) => { if (active) setScope({ path, source: choices, providers }); },
      (failure: unknown) => { if (active) setScope({ path, source: choices, providers: [], error: plainMessage(failure) }); },
    );
    return () => { active = false; };
  }, [path, projectChoices, choices]);
  const current = scope && scope.path === path && scope.source === choices ? scope : null;
  const canPrepare = project?.repo && current?.providers.some(choice => choice.available);
  useEffect(() => {
    if (!prepareCheckout || !path || !canPrepare) return;
    void prepareCheckout(path).catch(() => {});
    return () => { void prepareCheckout(null).catch(() => {}); };
  }, [path, canPrepare, prepareCheckout]);
  const offered = (current?.providers ?? choices).filter((choice) => choice.installed);
  const firstAvailable = offered.find((choice) => choice.available)?.provider ?? null;
  const [provider, setProvider] = useState<string | null>(saved?.provider ?? null);
  const [models, setModels] = useState<Record<string, string>>(saved?.models ?? {});
  const [levels, setLevels] = useState(lastLevels);
  const [trust, setTrust] = useState<Trust | null>(saved?.trust ?? null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [message, setMessage] = useState(saved?.message ?? "");
  const writing = message !== "";
  useEffect(() => onWriting?.(writing), [writing, onWriting]);
  const chosen = provider ?? firstAvailable ?? offered[0]?.provider ?? null;
  useEffect(()=>onScope?.(path || null, chosen ?? ""),[path,chosen,onScope]);
  const picker = useSkillPicker(skills, message, setMessage, composer);
  const choice = offered.find((known) => known.provider === chosen) ?? null;
  // "" keeps the provider's own default.
  const model = chosen ? (models[chosen] ?? "") : "";
  const reasoning = offeredLevel(choice, levels);
  const level = trust ?? defaultTrust;
  const [pending, setPending] = useState<Pending[]>(() => mediaSrc ? pendingFiles(saved?.files ?? [], mediaSrc) : []);
  useEffect(() => {
    if (restore) saveNew({ trust: level, message, project, provider, models, files: pending.map(entry => entry.file) });
  }, [restore, message, project, provider, models, pending, level]);
  useEffect(() => {
    if (restore) return onNewCleared(() => {
      setMessage("");
      setPending([]);
    });
  }, [restore]);
  const [saving, setSaving] = useState(0);
  const [attachError, setAttachError] = useState<string | null>(null);
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const urls = previews.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);
  const attach = (files: File[]) => {
    setAttachError(null);
    for (const file of files) {
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      setSaving((count) => count + 1);
      saveAttachment(file).then(
        (saved) => setPending((items) => [...items, { file: saved, preview }]),
        (failure: unknown) => {
          URL.revokeObjectURL(preview);
          previews.current.delete(preview);
          setAttachError(plainMessage(failure));
        },
      ).finally(() => setSaving((count) => count - 1));
    }
  };
  const remove = (path: string) => {
    const item = pending.find((entry) => entry.file.path === path);
    if (!item) return;
    URL.revokeObjectURL(item.preview);
    previews.current.delete(item.preview);
    setPending((items) => items.filter((entry) => entry.file.path !== path));
  };
  const missingModel = model !== "" && choice?.available && !choice.models.some(option => option.id === model);
  const ready = !missingModel && saving === 0 && (!path || current !== null) && chosen !== null && choice?.available === true && (message.trim() !== "" || pending.length > 0);
  const trustLabel = TRUST.find((option) => option.value === level);
  const start = (at?: number) => {
    const text = message.trim();
    if (ready)
      onStart(chosen, project?.path ?? null, text, {
        model: model || null,
        thoughtLevel: reasoning,
        trust: level,
      }, pending.map(({ file }) => file), at);
  };
  return (
    <div className={cn("mx-auto flex w-full max-w-3xl flex-col gap-5 px-5 pb-6 sm:px-8", under ? "pt-8" : first ? "pt-[6vh] sm:pt-[16vh]" : "pt-[8vh] sm:pt-[25vh]")}>
      <h1 className={cn("font-heading leading-tight font-semibold tracking-tight text-balance", under ? "text-lg" : "text-[clamp(1.6rem,3vw,2.1rem)]")}>What should we work on?</h1>

      <FolderPicker
        value={project} first={first}
        composer={composer}
        recent={recentFolders}
        chooseProject={chooseProject}
        listFolders={listFolders}
        onChange={(folder) => {
          if (folder?.path !== path) setScope(null);
          setProject(folder);
          composer.current?.focus();
        }}
      />

      {first && !path && <p className="-mt-2 text-sm text-muted-foreground">The agent works in this folder, and asks you before risky steps such as a push or a deletion.</p>}

      <form
        className="flex flex-col gap-2"
        aria-label="New thread"
        onSubmit={(event) => {
          event.preventDefault();
          start();
        }}
      >
        <DropZone onFiles={attach} className={cn("@container/composer relative flex flex-col rounded-2xl transition-shadow focus-within:ring-2 focus-within:ring-teal-600/40", RAISED)}>
          <SkillList picker={picker} />
          <SkillProblem picker={picker} />
          <PendingFiles pending={pending} onRemove={remove} />
          <SkillField
            picker={picker} field={composer}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files);
              if (!files.length) return;
              event.preventDefault();
              attach(files);
            }}
            autoFocus
            className="max-h-72 min-h-28 @max-[33rem]/composer:min-h-20 rounded-2xl md:text-base border-0 bg-transparent px-5 pt-4 text-base shadow-none focus-visible:ring-0 dark:bg-transparent"
            aria-label="Message" title={touch() ? undefined : "Enter starts · Shift+Enter new line"}
            placeholder="Describe the outcome or ask a question"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              // As in a thread: Enter starts, Shift+Enter is a new line.
              if (sends(event)) {
                event.preventDefault();
                start();
              }
            }}
          />
          {/* The buttons show together, once the providers are known, so none of them jumps aside. */}
          <div className={cn("flex items-center gap-2 px-3 pb-3 @max-[33rem]/composer:gap-0.5 @max-[33rem]/composer:px-2 @max-[33rem]/composer:pb-2", !choicesLoaded && "invisible")}>
            <AttachButton onFiles={attach} />
            <AgentPicker agents={offered} chosen={choice} model={model} onPick={(picked, model) => {
              setProvider(picked);
              setModels({ ...models, [picked]: model });
            }} />
            {choice?.available && <Reasoning choice={choice} level={reasoning} onPick={(picked) => setLevels(rememberLevel(choice.provider, picked))} />}
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="xs" className={cn(chip, "text-muted-foreground")} aria-label="Permissions" title={trustLabel?.note} />}>
                <IconShieldHalf data-icon="inline-start" />{trustLabel?.label}
                <IconChevronDown data-icon="inline-end" className="@max-[33rem]/composer:hidden" />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" className="w-auto min-w-72">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Permissions</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={level} onValueChange={(picked: Trust) => setTrust(picked)}>
                    {TRUST.map((option) => (
                      <DropdownMenuRadioItem key={option.value} value={option.value} className="items-start">
                        <span className="flex flex-col">
                          <span>{option.label}</span>
                          <span className="text-xs text-muted-foreground">{option.note}</span>
                        </span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button type="submit" size="icon-sm" className="ml-auto size-8 rounded-full pointer-coarse:size-10" aria-label="Start thread" disabled={!ready}>
              <IconArrowUp />
            </Button>
          </div>
        </DropZone>
        <ComposerLine>
          {choice?.available && <QuotaNotice source={usage} provider={choice.provider} onSwitch={setProvider} later={{ ready, send: start }}
            others={offered.filter(known => known.available && known.provider !== choice.provider).map(known => known.provider)} />}
        </ComposerLine>
        {current?.error && <ErrorText>{current.error}</ErrorText>}
        {!current?.error && offered.length === 0 && choicesError && <ErrorText>Could not load the providers: {choicesError}</ErrorText>}
        {!current?.error && choicesLoaded && offered.length === 0 && !choicesError && (
          <p className="text-sm text-muted-foreground">
            No providers yet.{" "}
            <Button variant="link" className="h-auto p-0" onClick={onOpenProviders}>
              Check your providers
            </Button>{" "}
            first.
          </p>
        )}
        {attachError && <ErrorText>{attachError}</ErrorText>}
        {saving > 0 && <span role="status">Attaching files…</span>}
        {(!path || current) && !current?.error && (
          <div className="px-3 text-sm text-muted-foreground empty:hidden" role="status">
            {provider && !choice && offered.length > 0 && <>
              {providerName(provider)} is no longer available for this draft.{" "}
              {firstAvailable ? (
                <Button type="button" variant="link" className="h-auto p-0" onClick={() => setProvider(firstAvailable)}>
                  Use {providerName(firstAvailable)}
                </Button>
              ) : "Check your providers."}
            </>}
            {missingModel && choice && <p>
              {model} is no longer offered in the model picker.{" "}
              <Button type="button" variant="link" className="h-auto p-0"
                onClick={() => setModels({ ...models, [choice.provider]: "" })}>
                Use provider default
              </Button>
            </p>}
          </div>
        )}
        {choice && !choice.available && (
          <p className="px-3 text-sm text-muted-foreground">
            {providerName(choice.provider)} cannot lead a thread yet: {choice.reason}.{" "}
            <Button variant="link" className="h-auto p-0" onClick={onOpenProviders}>
              Check providers
            </Button>
          </p>
        )}
        {error && <ErrorText>{error}</ErrorText>}
      </form>
      {first && choicesLoaded && !message && <FirstRun agents={offered} onProviders={onOpenProviders} onExample={(text) => { setMessage(text); composer.current?.focus(); }} />}
    </div>
  );
}
