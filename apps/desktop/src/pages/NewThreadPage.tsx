import { useState } from "react";

import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import styles from "./ThreadPage.module.css";

interface Props {
  choices: MainAgentChoice[];
  onStart(provider: string, project: string | null, message: string): void;
  error: string | null;
  onOpenProviders(): void;
}

export function NewThreadPage({ choices, onStart, error, onOpenProviders }: Props) {
  const firstAvailable = choices.find((choice) => choice.available)?.provider ?? null;
  const [provider, setProvider] = useState<string | null>(firstAvailable);
  const [project, setProject] = useState("");
  const [message, setMessage] = useState("");
  const chosen = provider ?? firstAvailable;
  const ready = chosen !== null && message.trim() !== "";
  return (
    <form
      className={styles.newThread}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onStart(chosen, project.trim() || null, message.trim());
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
        {choices.map((choice) => (
          <label key={choice.provider} className={styles.choice} data-available={choice.available}>
            <input
              type="radio"
              name="provider"
              value={choice.provider}
              disabled={!choice.available}
              checked={chosen === choice.provider}
              onChange={() => setProvider(choice.provider)}
            />
            <span className={styles.choiceName}>{choice.provider}</span>
            <span className={styles.choiceNote}>
              {choice.available ? `write turns in mode ${choice.mode ?? "default"}` : `cannot be main agent: ${choice.reason ?? ""}`}
            </span>
          </label>
        ))}
      </fieldset>
      <label className={styles.field}>
        <span>Project folder (optional)</span>
        <input
          className={styles.textInput}
          value={project}
          placeholder="C:\code\e-forms"
          onChange={(event) => setProject(event.target.value)}
        />
      </label>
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
