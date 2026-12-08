import { useState } from "react";

import type { FolderEntry } from "../contracts/FolderEntry";
import type { FolderListing } from "../contracts/FolderListing";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ModelOption } from "../contracts/ModelOption";
import type { ThreadChoice } from "../contracts/ThreadChoice";
import type { Trust } from "../contracts/Trust";
import { FolderPicker } from "./FolderPicker";
import styles from "./ThreadPage.module.css";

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
    <label className={styles.field}>
      <span>{label}</span>
      <select className={styles.textInput} value={value} disabled={options.length === 0} onChange={(event) => onChange(event.target.value)}>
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
    <form
      className={styles.newThread}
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
      <h2 className={styles.title}>New thread</h2>
      <fieldset className={styles.fieldset}>
        <legend>Main agent</legend>
        {choices.length === 0 && (
          <p className={styles.meta}>
            No providers yet.{" "}
            <button type="button" className={styles.link} onClick={onOpenProviders}>
              Check your providers
            </button>{" "}
            first.
          </p>
        )}
        {choices.map((known) => (
          <label key={known.provider} className={styles.choice} data-available={known.available}>
            <input
              type="radio"
              name="provider"
              value={known.provider}
              disabled={!known.available}
              checked={chosen === known.provider}
              onChange={() => setProvider(known.provider)}
            />
            <span className={styles.choiceName}>{known.provider}</span>
            <span className={styles.choiceNote}>{known.available ? "" : `cannot be main agent: ${known.reason ?? ""}`}</span>
          </label>
        ))}
      </fieldset>
      {choice && choice.available && (
        <div className={styles.pickers}>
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
      <fieldset className={styles.fieldset}>
        <legend>Trust</legend>
        {TRUST.map((option) => (
          <label key={option.value} className={styles.choice}>
            <input
              type="radio"
              name="trust"
              value={option.value}
              checked={level === option.value}
              onChange={() => setTrust(option.value)}
            />
            <span className={styles.choiceName}>{option.label}</span>
            <span className={styles.choiceNote}>{option.note}</span>
          </label>
        ))}
      </fieldset>
      <FolderPicker value={project} onChange={setProject} recent={recentFolders} listFolders={listFolders} />
      <label className={styles.field}>
        <span>Message</span>
        <textarea className={styles.input} value={message} onChange={(event) => setMessage(event.target.value)} />
      </label>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <div>
        <button type="submit" className={`${styles.button} ${styles.primary}`} disabled={!ready}>
          Start thread
        </button>
      </div>
    </form>
  );
}
