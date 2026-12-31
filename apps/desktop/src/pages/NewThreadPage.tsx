import squad from "@/assets/squad.svg";
import { wordScope } from "@/dictation/words";
import { DictateButton, useDictation } from "./Dictation";
import { ComposerLine } from "./ComposerLine";
import { QuotaNotice } from "./QuotaNotice";
import type { UsageSource } from "./ProviderUsage";
import { SkillField, SkillList, SkillProblem, useSkillPicker } from "@/components/skill-picker";
import type { SkillCommand } from "@/lib/skills";
import { recoverNew, saveNew, pendingFiles, onNewCleared } from "./composeState";
import { lastLevels, offeredLevel, rememberLevel } from "./lastLevels";
import { carriedTrust, lastSetup, rememberSetup } from "./lastSetup";
import { levelOf, SetupMenu } from "./SetupMenu";
import { IconArrowUp } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";

import { AttachButton, DropZone, PendingFiles, type Pending } from "../components/media";
import type { MediaFile } from "../contracts/MediaFile";
import type { FolderEntry } from "../contracts/FolderEntry";
import type { FolderListing } from "../contracts/FolderListing";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ThreadChoice } from "../contracts/ThreadChoice";
import type { Trust } from "../contracts/Trust";
import { FirstRun, type Connection } from "./FirstRun";
import { ModelChoices, modelName } from "./AgentPicker";
import { FolderPicker } from "./FolderPicker";
import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import { sends, touch } from "@/lib/touch";
import { RAISED } from "@/lib/glass";
import { cn, message as plainMessage, providerName } from "@/lib/utils";

interface Props {
  /** No thread has been started yet. */
  first?: boolean;
  connection: Connection;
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
  /** Project folders of earlier threads, newest first. */
  recentFolders: string[];
  chooseProject?(): Promise<FolderEntry | null>;
  listFolders(path: string | null): Promise<FolderListing>;
}


const NO_SKILLS: SkillCommand[] = [];

/** Spec 46, 47: the start page. Pick a project, say what you need; the agent and trust sit in the composer as in a thread. */
export function NewThreadPage({ connection, skills = NO_SKILLS, onScope, restore, mediaSrc, choices, choicesError = null, choicesLoaded = true, projectChoices, prepareCheckout, defaultTrust, onStart, saveAttachment, error, onOpenProviders, first = false, recentFolders, listFolders, chooseProject, usage }: Props) {
  const [saved] = useState(() => restore ? recoverNew() : null);
  const [last] = useState(() => restore ? lastSetup() : null);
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
  const [provider, setProvider] = useState<string | null>(saved?.provider ?? last?.provider ?? null);
  const [models, setModels] = useState<Record<string, string>>(saved?.models ?? last?.models ?? {});
  const [levels, setLevels] = useState(lastLevels);
  const [trust, setTrust] = useState<Trust | null>(saved?.trust ?? null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [message, setMessage] = useState(saved?.message ?? "");
  const chosen = provider ?? firstAvailable ?? offered[0]?.provider ?? null;
  useEffect(() => {
    if (choicesLoaded) onScope?.(path || null, chosen ?? "");
  }, [choicesLoaded, path, chosen, onScope]);
  const picker = useSkillPicker(skills, message, setMessage, composer);
  const choice = offered.find((known) => known.provider === chosen) ?? null;
  // "" keeps the provider's own default.
  const model = chosen ? (models[chosen] ?? "") : "";
  const reasoning = offeredLevel(choice, levels);
  const level = trust ?? (last && carriedTrust(last, defaultTrust)) ?? defaultTrust;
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
  const start = (at?: number) => {
    const text = message.trim();
    if (ready)
      onStart(chosen, project?.path ?? null, text, {
        model: model || null,
        thoughtLevel: reasoning,
        trust: level,
      }, pending.map(({ file }) => file), at);
  };
  const dictation = useDictation(message, setMessage, composer, start, wordScope(path));
  return (
    <div className={cn("mx-auto flex w-full max-w-3xl flex-col gap-5 px-5 pb-6 sm:px-8", first ? "pt-[4vh] sm:pt-[8vh]" : "pt-[10vh] sm:pt-[25vh]")}>
      <img src={squad} alt="Squad" className="h-12 w-auto self-start sm:h-16 [@media(max-height:600px)]:hidden" />
      <h1 className="font-heading text-[clamp(1.6rem,3vw,2.1rem)] leading-tight font-semibold tracking-tight text-balance">What should we work on?</h1>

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

      <form
        className="flex flex-col gap-2"
        aria-label="New thread"
        onSubmit={(event) => {
          event.preventDefault();
          dictation.send();
        }}
      >
        <DropZone onFiles={attach} className={cn("@container/composer relative flex flex-col rounded-2xl transition-shadow focus-within:ring-2 focus-within:ring-teal-600/40", RAISED)}>
          <SkillList picker={picker} />
          <SkillProblem picker={picker} />
          <PendingFiles pending={pending} onRemove={remove} />
          <SkillField
            picker={picker} field={composer} dictation={dictation}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files);
              if (!files.length) return;
              event.preventDefault();
              attach(files);
            }}
            autoFocus
            className="max-h-72 min-h-28 rounded-2xl md:text-base border-0 bg-transparent px-5 pt-4 text-base shadow-none focus-visible:ring-0 dark:bg-transparent @max-[33rem]/composer:min-h-20"
            aria-label="Message" title={touch() ? undefined : "Enter starts · Shift+Enter new line"}
            placeholder="Describe the outcome or ask a question"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              // As in a thread: Enter starts, Shift+Enter is a new line.
              if (sends(event)) {
                event.preventDefault();
                dictation.send();
              }
            }}
          />
          {/* The buttons show together, once the providers are known, so none of them jumps aside. */}
          <div className={cn("flex items-center gap-2 px-3 pb-3 @max-[33rem]/composer:gap-0.5 @max-[33rem]/composer:px-2 @max-[33rem]/composer:pb-2", !choicesLoaded && "invisible")}>
            <AttachButton onFiles={attach} />
            <SetupMenu provider={chosen} model={modelName(choice, model)} choice={choice?.available ? choice : null} level={reasoning} trust={level}
              onTrust={(trust) => {
                setTrust(trust);
                rememberSetup({ trust, from: defaultTrust });
              }}
              onLevel={(picked) => { if (choice) setLevels(rememberLevel(choice.provider, picked)); }}>
              <ModelChoices agents={offered} chosen={choice} model={model} usage={usage} onPick={(picked, model) => {
                setProvider(picked);
                // The effort on screen goes with the user to a provider that has it.
                const taken = levelOf(choice, reasoning);
                if (picked !== chosen && taken && !levels[picked] && offered.find(({ provider }) => provider === picked)?.thoughtLevels.some(({ id }) => id === taken)) setLevels({ ...levels, [picked]: taken });
                const next = { ...models, [picked]: model };
                setModels(next);
                rememberSetup({ provider: picked, models: next });
              }} />
            </SetupMenu>
            <div className="ml-auto flex shrink-0 items-center gap-2 @max-[33rem]/composer:gap-0.5">
              <DictateButton dictation={dictation} />
              <Button type="submit" size="icon-sm" className="size-8 rounded-full pointer-coarse:size-10" aria-label="Start thread" disabled={!ready}>
                <IconArrowUp />
              </Button>
            </div>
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
      {!path && message.trim() && (
        <p className="-mt-2 text-sm text-muted-foreground" role="status">
          Choose a folder above to read or change project files. You can ask general questions without one.
        </p>
      )}
      {first && choicesLoaded && <FirstRun connection={connection} choice={choice} trust={level} folder={project?.name}
        onOpenProviders={onOpenProviders} drafting={Boolean(message)} onExample={(text) => { setMessage(text); composer.current?.focus(); }} />}
    </div>
  );
}
