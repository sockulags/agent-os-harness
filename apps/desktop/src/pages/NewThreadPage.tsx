import { IconArrowUp, IconChevronDown } from "@tabler/icons-react";
import { useEffect, useState } from "react";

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
  choices: MainAgentChoice[];
  projectChoices(project: string): Promise<MainAgentChoice[]>;
  defaultTrust: Trust;
  onStart(provider: string, project: string | null, message: string, choice: ThreadChoice): void;
  error: string | null;
  onOpenProviders(): void;
  /** Project folders of earlier threads, newest first. */
  recentFolders: string[];
  listFolders(path: string | null): Promise<FolderListing>;
}

const TRUST: { value: Trust; label: string; note: string }[] = [
  { value: "ask", label: "Ask me", note: "follows every Agent OS step, shows its plan first, and every change and command waits for your yes" },
  { value: "standard", label: "Auto", note: "runs on its own; only merge, deploy, force-push, deleting data or messages wait for your yes" },
  { value: "full", label: "Full", note: "nothing waits" },
];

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
export function NewThreadPage({ choices, projectChoices, defaultTrust, onStart, error, onOpenProviders, recentFolders, listFolders }: Props) {
  const [project, setProject] = useState<FolderEntry | null>(null);
  const [scope, setScope] = useState<{ path: string; providers: MainAgentChoice[]; error?: string } | null>(null);
  const path = project?.path;
  useEffect(() => {
    if (!path) return;
    let active = true;
    projectChoices(path).then(
      (providers) => { if (active) setScope({ path, providers }); },
      (failure: unknown) => { if (active) setScope({ path, providers: [], error: String(failure) }); },
    );
    return () => { active = false; };
  }, [path, projectChoices, choices]);
  const current = scope?.path === path ? scope : null;
  const offered = (current?.providers ?? choices).filter((choice) => choice.installed);
  const firstAvailable = offered.find((choice) => choice.available)?.provider ?? null;
  const [provider, setProvider] = useState<string | null>(null);
  const [models, setModels] = useState<Record<string, string>>({});
  const [trust, setTrust] = useState<Trust | null>(null);
  const [message, setMessage] = useState("");
  const chosen = provider ?? firstAvailable ?? offered[0]?.provider ?? null;
  const choice = offered.find((known) => known.provider === chosen) ?? null;
  // "" keeps the provider's own default.
  const model = chosen ? (models[chosen] ?? "") : "";
  const level = trust ?? defaultTrust;
  const ready = (!path || current !== null) && chosen !== null && choice?.available === true && message.trim() !== "";
  const modelName = choice?.models.find((option) => option.id === (model || choice.defaultModel))?.name ?? (model || choice?.defaultModel || "default");
  const trustLabel = TRUST.find((option) => option.value === level);
  const start = () => {
    if (ready)
      onStart(chosen, project?.path ?? null, message.trim(), {
        model: model || null,
        // Spec 63: reasoning is set per provider on the Providers page; the core applies it.
        thoughtLevel: null,
        trust: level,
      });
  };
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-8 px-8 pt-4 pb-[14vh]">
      <header className="flex flex-col gap-1.5">
        <h2 className="font-heading text-2xl font-semibold tracking-tight">What should we work on?</h2>
        <p className="text-sm text-muted-foreground">Pick a project, then say what you need. The main agent plans it and hands parts to workers.</p>
      </header>

      <FolderPicker value={project} onChange={setProject} recent={recentFolders} listFolders={listFolders} />

      <form
        className="flex flex-col gap-2"
        aria-label="New thread"
        onSubmit={(event) => {
          event.preventDefault();
          start();
        }}
      >
        {current?.error && <ErrorText>{current.error}</ErrorText>}
        {!current?.error && offered.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No providers yet.{" "}
            <Button variant="link" className="h-auto p-0" onClick={onOpenProviders}>
              Check your providers
            </Button>{" "}
            first.
          </p>
        )}
        <div className={cn("flex flex-col rounded-3xl", RAISED)}>
          <Textarea
            className="max-h-72 min-h-28 rounded-3xl border-0 bg-transparent px-5 pt-4 text-base shadow-none focus-visible:ring-0 dark:bg-transparent"
            aria-label="Message"
            placeholder="Describe the bug, the feature or the question"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              // As in a thread: Enter starts, Shift+Enter is a new line.
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                start();
              }
            }}
          />
          <div className="flex items-center gap-2 px-3 pb-3">
            {/* Spec 63: at most three providers, so they sit side by side instead of in a menu. */}
            <div role="radiogroup" aria-label="Main agent" className="flex rounded-full bg-foreground/5 p-0.5">
              {offered.map((known) => (
                <button
                  key={known.provider}
                  type="button"
                  role="radio"
                  aria-checked={chosen === known.provider}
                  aria-disabled={!known.available}
                  onClick={() => setProvider(known.provider)}
                  className="rounded-full px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground aria-disabled:opacity-50 aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-sm dark:aria-checked:bg-white/10"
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
            <span className="ml-auto min-w-0 truncate text-[0.7rem] text-muted-foreground/70">Enter starts · Shift+Enter new line</span>
            <Button type="submit" size="icon-sm" className="rounded-full" aria-label="Start thread" disabled={!ready}>
              <IconArrowUp />
            </Button>
          </div>
        </div>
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
