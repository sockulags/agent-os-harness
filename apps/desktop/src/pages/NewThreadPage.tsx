import { QuotaNotice } from "./QuotaNotice";
import type { UsageSource } from "./ProviderUsage";
import { TRUST as TRUST_NOTE, TRUST_LABEL, TRUST_ORDER } from "./trust";
import { recoverNew, saveNew, pendingFiles, onNewCleared } from "./composeState";
import { Reasoning } from "./Reasoning";
import { IconArrowUp, IconChevronDown } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";

import { AttachButton, DropZone, PendingFiles, type Pending } from "../components/media";
import type { MediaFile } from "../contracts/MediaFile";
import type { FolderEntry } from "../contracts/FolderEntry";
import type { FolderListing } from "../contracts/FolderListing";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ModelOption } from "../contracts/ModelOption";
import type { ThreadChoice } from "../contracts/ThreadChoice";
import type { Trust } from "../contracts/Trust";
import { FolderPicker } from "./FolderPicker";
import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { RAISED } from "@/lib/glass";
import { cn, providerName } from "@/lib/utils";

interface Props {
  /** Where to read how much is left of each provider's limits. */
  usage?: UsageSource;
  skills?: {name:string;description:string}[];
  onScope?(project:string|null,provider:string): void;

  restore?: boolean;
  mediaSrc?(path: string): string;
  choices: MainAgentChoice[];
  projectChoices(project: string): Promise<MainAgentChoice[]>;
  prepareCheckout?(project: string | null): Promise<void>;
  /** Why the providers could not be read; an empty list alone means there are none. */
  choicesError?: string | null;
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

const TRUST = TRUST_ORDER.map((value) => ({ value, label: TRUST_LABEL[value], note: TRUST_NOTE[value] }));

const chip = "font-normal data-popup-open:bg-muted";

/** The provider's own values; "" keeps its default, named when the probe saw it. */
function OptionGroup({ label, options, fallback, value, onChange }: { label: string; options: ModelOption[]; fallback: string | null; value: string; onChange(value: string): void }) {
  if (options.length === 0) return null;
  const named = options.find((option) => option.id === fallback)?.name ?? fallback;
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{label}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={value} onValueChange={(picked: string) => onChange(picked)}>
        <DropdownMenuRadioItem value="">{`Provider default (${named ?? "unnamed"})`}</DropdownMenuRadioItem>
        {options.map((option) => (
          <DropdownMenuRadioItem key={option.id} value={option.id}>
            {option.name}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuGroup>
  );
}

/** Spec 46, 47: the start page. Pick a project, say what you need; the agent and trust sit in the composer as in a thread. */
export function NewThreadPage({ skills=[], onScope, restore, mediaSrc, choices, choicesError = null, projectChoices, prepareCheckout, defaultTrust, onStart, saveAttachment, error, onOpenProviders, recentFolders, listFolders, chooseProject, usage }: Props) {
  const [saved] = useState(() => restore ? recoverNew() : null);
  const [project, setProject] = useState<FolderEntry | null>(saved?.project ?? null);
  const [scope, setScope] = useState<{ path: string; source: MainAgentChoice[]; providers: MainAgentChoice[]; error?: string } | null>(null);
  const path = project?.path;
  useEffect(() => {
    if (!path) return;
    let active = true;
    projectChoices(path).then(
      (providers) => { if (active) setScope({ path, source: choices, providers }); },
      (failure: unknown) => { if (active) setScope({ path, source: choices, providers: [], error: String(failure) }); },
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
  const [trust, setTrust] = useState<Trust | null>(saved?.trust ?? null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [message, setMessage] = useState(saved?.message ?? "");
  const chosen = provider ?? firstAvailable ?? offered[0]?.provider ?? null;
  useEffect(()=>onScope?.(path || null, chosen ?? ""),[path,chosen,onScope]);
  const suggestions = /^\/[\w:-]*$/.test(message) ? skills.filter(skill=>skill.name.toLowerCase().startsWith(message.slice(1).toLowerCase())) : [];
  const [picked,setPicked]=useState(0);
  const selectSkill=(name:string)=>{setMessage(`/${name} `); setPicked(0);composer.current?.focus();};
  const choice = offered.find((known) => known.provider === chosen) ?? null;
  // "" keeps the provider's own default.
  const model = chosen ? (models[chosen] ?? "") : "";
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
          setAttachError(failure instanceof Error ? failure.message : String(failure));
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
  const modelName = choice?.models.find((option) => option.id === (model || choice.defaultModel))?.name ?? (model || choice?.defaultModel || "default");
  const trustLabel = TRUST.find((option) => option.value === level);
  const start = (at?: number) => {
    const text = message.trim();
    if (ready)
      onStart(chosen, project?.path ?? null, text, {
        model: model || null,
        // Spec 63: reasoning is set per provider on the Providers page; the core applies it.
        thoughtLevel: null,
        trust: level,
      }, pending.map(({ file }) => file), at);
  };
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-5 px-5 pt-6 pb-[10vh] sm:px-8">
      <h1 className="font-heading text-[clamp(1.6rem,3vw,2.1rem)] leading-tight font-semibold tracking-tight text-balance">What should we work on?</h1>

      <FolderPicker
        value={project}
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
          start();
        }}
      >
        {current?.error && <ErrorText>{current.error}</ErrorText>}
        {!current?.error && offered.length === 0 && choicesError && <ErrorText>Could not load the providers: {choicesError}</ErrorText>}
        {!current?.error && offered.length === 0 && !choicesError && (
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
        {choice?.available && <QuotaNotice source={usage} provider={choice.provider} onSwitch={setProvider} later={{ ready, send: start }}
          others={offered.filter(known => known.available && known.provider !== choice.provider).map(known => known.provider)} />}
        <DropZone onFiles={attach} className={cn("@container/composer relative flex flex-col rounded-2xl transition-shadow focus-within:ring-2 focus-within:ring-teal-600/40", RAISED)}>
          {suggestions.length>0 && <div role="listbox" aria-label="Skills" className="absolute bottom-full left-0 z-20 mb-2 max-h-44 w-96 max-w-full overflow-auto rounded-2xl bg-popover p-1 shadow-lg">
            {suggestions.map((skill,i)=><button type="button" key={skill.name} role="option" aria-selected={i===picked%suggestions.length}
              className="flex w-full items-baseline gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs hover:bg-foreground/5 aria-selected:bg-foreground/10" onMouseDown={e=>e.preventDefault()} onClick={()=>selectSkill(skill.name)}>
                <span className="font-mono">/{skill.name}</span><span className="truncate text-muted-foreground">{skill.description}</span>
            </button>)}</div>}
          <PendingFiles pending={pending} onRemove={remove} />
          <Textarea
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files);
              if (!files.length) return;
              event.preventDefault();
              attach(files);
            }}
            ref={composer}
            autoFocus
            className="max-h-72 min-h-28 rounded-2xl md:text-base border-0 bg-transparent px-5 pt-4 text-base shadow-none focus-visible:ring-0 dark:bg-transparent"
            aria-label="Message"
            placeholder="Describe the outcome or ask a question"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              if (!event.nativeEvent.isComposing && suggestions.length && !event.shiftKey && ["ArrowUp","ArrowDown","Enter","Tab"].includes(event.key)) {
                event.preventDefault();
                if (event.key.startsWith("Arrow")) setPicked((picked+suggestions.length+(event.key==="ArrowUp"?-1:1))%suggestions.length);
                else selectSkill(suggestions[picked%suggestions.length]!.name);
                return;
              }
              // As in a thread: Enter starts, Shift+Enter is a new line.
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                start();
              }
            }}
          />
          <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
            <AttachButton onFiles={attach} />
            {/* Spec 63: at most three providers, so they sit side by side instead of in a menu. */}
            <div role="radiogroup" aria-label="Main agent" className="flex max-w-full flex-wrap rounded-xl bg-foreground/5 p-0.5">
              {offered.map((known) => (
                <button
                  key={known.provider}
                  type="button"
                  role="radio"
                  aria-checked={chosen === known.provider}
                  aria-disabled={!known.available}
                  onClick={() => setProvider(known.provider)}
                  className="rounded-[10px] px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground aria-disabled:opacity-50 aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-sm dark:aria-checked:bg-white/10"
                >
                  {providerName(known.provider)}
                </button>
              ))}
            </div>
            {choice && choice.available && choice.models.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="xs" className={chip} aria-label="Model" />}>
                  {modelName}
                  <IconChevronDown data-icon="inline-end" />
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" className="w-auto min-w-48">
                  <OptionGroup
                    label="Model"
                    options={choice.models}
                    fallback={choice.defaultModel}
                    value={model}
                    onChange={(value) => setModels({ ...models, [choice.provider]: value })}
                  />
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Reasoning choice={choice} />
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="xs" className={cn(chip, "text-muted-foreground")} aria-label="Trust" title={trustLabel?.note} />}>
                {trustLabel?.label}
                <IconChevronDown data-icon="inline-end" />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" className="w-auto min-w-72">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Trust</DropdownMenuLabel>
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
            <span className="min-w-0 flex-1 text-right text-xs text-balance text-muted-foreground @max-[33rem]/composer:order-last @max-[33rem]/composer:flex-none @max-[33rem]/composer:basis-full @max-[33rem]/composer:text-center">Enter starts · Shift+Enter new line</span>
            <Button type="submit" size="icon-sm" className="ml-auto size-8 rounded-xl" aria-label="Start thread" disabled={!ready}>
              <IconArrowUp />
            </Button>
          </div>
        </DropZone>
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
    </div>
  );
}
