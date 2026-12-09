import { IconArrowUp, IconChevronDown } from "@tabler/icons-react";
import { useState } from "react";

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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { RAISED } from "@/lib/glass";
import { cn } from "@/lib/utils";

interface Props {
  choices: MainAgentChoice[];
  defaultTrust: Trust;
  onStart(provider: string, project: string | null, message: string, choice: ThreadChoice): void;
  error: string | null;
  onOpenProviders(): void;
  /** Project folders of earlier threads, newest first. */
  recentFolders: string[];
  listFolders(path: string | null): Promise<FolderListing>;
}

const TRUST: { value: Trust; label: string; note: string }[] = [
  { value: "ask", label: "Ask me", note: "every change and every command waits for your yes" },
  { value: "standard", label: "Standard", note: "risky commands (gate.confirmPatterns) wait for your yes" },
  { value: "full", label: "Full", note: "nothing waits; the run rules still hold" },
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
export function NewThreadPage({ choices, defaultTrust, onStart, error, onOpenProviders, recentFolders, listFolders }: Props) {
  const firstAvailable = choices.find((choice) => choice.available)?.provider ?? null;
  const [provider, setProvider] = useState<string | null>(firstAvailable);
  const [models, setModels] = useState<Record<string, string>>({});
  const [levels, setLevels] = useState<Record<string, string>>({});
  const [trust, setTrust] = useState<Trust | null>(null);
  const [project, setProject] = useState<FolderEntry | null>(null);
  const [message, setMessage] = useState("");
  const chosen = provider ?? firstAvailable;
  const choice = choices.find((known) => known.provider === chosen) ?? null;
  // "" keeps the provider's own default.
  const model = chosen ? (models[chosen] ?? "") : "";
  const thoughtLevel = chosen ? (levels[chosen] ?? "") : "";
  const level = trust ?? defaultTrust;
  const ready = chosen !== null && message.trim() !== "";
  const modelName = choice?.models.find((option) => option.id === (model || choice.defaultModel))?.name ?? (model || choice?.defaultModel || "default");
  const levelName = choice?.thoughtLevels.find((option) => option.id === thoughtLevel)?.name;
  const trustLabel = TRUST.find((option) => option.value === level);
  const start = () => {
    if (ready)
      onStart(chosen, project?.path ?? null, message.trim(), {
        model: model || null,
        thoughtLevel: thoughtLevel || null,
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
        {choices.length === 0 && (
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
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="secondary" size="xs" className={chip} aria-label="Main agent" disabled={choices.length === 0} />}>
                {chosen ?? "No agent"} · {modelName}
                {levelName ? ` · ${levelName}` : ""}
                <IconChevronDown data-icon="inline-end" />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" className="w-auto min-w-64">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Main agent</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={chosen ?? ""} onValueChange={(picked: string) => setProvider(picked)}>
                    {choices.map((known) => (
                      <DropdownMenuRadioItem key={known.provider} value={known.provider} disabled={!known.available} className="items-start">
                        <span className="flex flex-col">
                          <span>{known.provider}</span>
                          {!known.available && <span className="text-xs text-muted-foreground">cannot be main agent: {known.reason ?? ""}</span>}
                        </span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuGroup>
                {choice && choice.available && (choice.models.length > 0 || choice.thoughtLevels.length > 0) && <DropdownMenuSeparator />}
                {choice && choice.available && (
                  <>
                    <OptionGroup
                      label="Model"
                      options={choice.models}
                      fallback={choice.defaultModel}
                      value={model}
                      onChange={(value) => setModels({ ...models, [choice.provider]: value })}
                    />
                    <OptionGroup
                      label="Thinking"
                      options={choice.thoughtLevels}
                      fallback={choice.defaultThoughtLevel}
                      value={thoughtLevel}
                      onChange={(value) => setLevels({ ...levels, [choice.provider]: value })}
                    />
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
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
            <span className="ml-auto text-[0.7rem] text-muted-foreground/70">Enter starts · Shift+Enter new line</span>
            <Button type="submit" size="icon-sm" className="rounded-full" aria-label="Start thread" disabled={!ready}>
              <IconArrowUp />
            </Button>
          </div>
        </div>
        {error && <ErrorText>{error}</ErrorText>}
      </form>
    </div>
  );
}
