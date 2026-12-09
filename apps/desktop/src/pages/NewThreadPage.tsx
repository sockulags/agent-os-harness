import { useState } from "react";

import type { FolderEntry } from "../contracts/FolderEntry";
import type { FolderListing } from "../contracts/FolderListing";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ModelOption } from "../contracts/ModelOption";
import type { ThreadChoice } from "../contracts/ThreadChoice";
import type { Trust } from "../contracts/Trust";
import { FolderPicker } from "./FolderPicker";
import { ErrorText, fieldClass, Page, selectClass } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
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

// Each choice is a small card; the native radio inside keeps keyboard and screen reader behaviour.
const choiceClass =
  "flex cursor-pointer flex-col gap-1 rounded-2xl border bg-card p-3 text-sm transition-colors hover:bg-muted/50 has-[:checked]:border-primary/50 has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/30";
const radioClass = "size-3.5 accent-primary";

/** A select of the provider's own values; "" keeps its default. */
function ProviderSelect({
  label,
  options,
  fallback,
  value,
  onChange,
}: {
  label: string;
  options: ModelOption[];
  fallback: string | null;
  value: string;
  onChange(value: string): void;
}) {
  const named = options.find((option) => option.id === fallback)?.name ?? fallback;
  return (
    <label className={fieldClass}>
      <span>{label}</span>
      <select className={selectClass} value={value} disabled={options.length === 0} onChange={(event) => onChange(event.target.value)}>
        <option value="">{options.length === 0 ? "The provider's default (the probe saw no choice)" : `Provider default (${named ?? "unnamed"})`}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
    </label>
  );
}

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
  return (
    <Page title="New thread" className="max-w-2xl">
      <form
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready)
            onStart(chosen, project?.path ?? null, message.trim(), {
              model: model || null,
              thoughtLevel: thoughtLevel || null,
              trust: level,
            });
        }}
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">Main agent</legend>
          {choices.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No providers yet.{" "}
              <Button variant="link" className="h-auto p-0" onClick={onOpenProviders}>
                Check your providers
              </Button>{" "}
              first.
            </p>
          )}
          <div className="grid grid-cols-3 gap-2">
            {choices.map((known) => (
              <label
                key={known.provider}
                className={cn(choiceClass, !known.available && "cursor-not-allowed opacity-60")}
                data-available={known.available}
              >
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    className={radioClass}
                    name="provider"
                    value={known.provider}
                    disabled={!known.available}
                    checked={chosen === known.provider}
                    onChange={() => setProvider(known.provider)}
                  />
                  <span className="font-medium">{known.provider}</span>
                </span>
                <span className="text-xs text-muted-foreground">{known.available ? "" : `cannot be main agent: ${known.reason ?? ""}`}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {choice && choice.available && (
          <div className="grid grid-cols-2 gap-4">
            <ProviderSelect
              label="Model"
              options={choice.models}
              fallback={choice.defaultModel}
              value={model}
              onChange={(value) => setModels({ ...models, [choice.provider]: value })}
            />
            <ProviderSelect
              label="Thinking"
              options={choice.thoughtLevels}
              fallback={choice.defaultThoughtLevel}
              value={thoughtLevel}
              onChange={(value) => setLevels({ ...levels, [choice.provider]: value })}
            />
          </div>
        )}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">Trust</legend>
          <div className="grid grid-cols-3 gap-2">
            {TRUST.map((option) => (
              <label key={option.value} className={choiceClass}>
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    className={radioClass}
                    name="trust"
                    value={option.value}
                    checked={level === option.value}
                    onChange={() => setTrust(option.value)}
                  />
                  <span className="font-medium">{option.label}</span>
                </span>
                <span className="text-xs text-muted-foreground">{option.note}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <FolderPicker value={project} onChange={setProject} recent={recentFolders} listFolders={listFolders} />
        <label className={fieldClass}>
          <span>Message</span>
          <Textarea className="min-h-28" value={message} onChange={(event) => setMessage(event.target.value)} />
        </label>
        {error && <ErrorText>{error}</ErrorText>}
        <div>
          <Button type="submit" disabled={!ready}>
            Start thread
          </Button>
        </div>
      </form>
    </Page>
  );
}
