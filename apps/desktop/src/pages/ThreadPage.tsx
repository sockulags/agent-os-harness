import { useEffect, useRef, useState } from "react";

import type { ThreadItem } from "../contracts/ThreadItem";
import type { ThreadView } from "../contracts/ThreadView";
import styles from "./ThreadPage.module.css";

interface Props {
  view: ThreadView;
  onSend(message: string): void;
  onStop(): void;
  onAnswer(card: string, answer: string): void;
  error: string | null;
}

const PHASE: Record<ThreadView["run"]["phase"], string> = {
  open: "not begun",
  begun: "begun",
  ended: "ended",
};

function short(text: string, length = 140): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > length ? `${line.slice(0, length - 1)}…` : line;
}

function Item({ item, onAnswer }: { item: ThreadItem; onAnswer: Props["onAnswer"] }) {
  switch (item.type) {
    case "user":
      return <div className={`${styles.bubble} ${styles.user}`}>{item.text}</div>;
    case "agent":
      return <div className={`${styles.bubble} ${styles.agent}`}>{item.text}</div>;
    case "thought":
      return <div className={styles.thought}>{item.text}</div>;
    case "tool":
      return (
        <div className={styles.line} data-kind="tool">
          <span className={styles.lineKind}>{item.kind || "tool"}</span>
          <span className={styles.lineText}>{short(item.title)}</span>
          <span className={styles.lineStatus}>{item.status}</span>
        </div>
      );
    case "harnessTool":
      return (
        <details className={styles.line} data-kind="harness">
          <summary>
            <span className={styles.lineKind}>harness</span>
            <span className={styles.lineText}>
              {item.tool} {short(item.arguments, 80)}
            </span>
          </summary>
          <pre className={styles.result}>{item.result}</pre>
        </details>
      );
    case "plan":
      return (
        <div className={styles.plan} aria-label="Task list">
          <span className={styles.lineKind}>task list</span>
          <ol>
            {item.entries.map((entry, index) => (
              <li key={index}>{entry}</li>
            ))}
          </ol>
        </div>
      );
    case "gate":
      if (item.decision === "allowed") return null;
      return (
        <div className={`${styles.gate} ${styles[item.decision]}`} role="note" aria-label={`Gate ${item.decision}`}>
          <strong>{item.decision === "refused" ? "Gate refused" : "Gate asked"}</strong> {item.subject}
          <p>{item.reason}</p>
        </div>
      );
    case "stage":
      return (
        <div className={styles.marker}>
          Stage begun: {item.journey} · {item.stage}
        </div>
      );
    case "runEnded":
      return <div className={styles.marker}>Run {item.run} ended</div>;
    case "card":
      return (
        <div className={styles.card} role="group" aria-label="Question for you">
          <p>{item.question}</p>
          {item.answer === null ? (
            <div className={styles.actions}>
              {(item.options.length ? item.options : ["OK"]).map((option) => (
                <button key={option} type="button" className={styles.button} onClick={() => onAnswer(item.id, option)}>
                  {option}
                </button>
              ))}
            </div>
          ) : (
            <p className={styles.answered}>You answered: {item.answer}</p>
          )}
        </div>
      );
    case "turnEnded":
      return item.stopReason === "end_turn" ? null : <div className={styles.marker}>Turn {item.stopReason}</div>;
    case "error":
      return (
        <div className={`${styles.gate} ${styles.refused}`} role="alert">
          {item.message}
        </div>
      );
  }
}

export function ThreadPage({ view, onSend, onStop, onAnswer, error }: Props) {
  const [draft, setDraft] = useState("");
  const { run } = view;
  const itemsRef = useRef<HTMLDivElement>(null);
  // New entries arrive at the bottom; keep them in sight.
  useEffect(() => {
    const items = itemsRef.current;
    if (items) items.scrollTop = items.scrollHeight;
  }, [view.items.length]);
  const send = () => {
    const message = draft.trim();
    if (!message) return;
    onSend(message);
    setDraft("");
  };
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h2 className={styles.title}>{view.meta.title}</h2>
        <p className={styles.meta}>
          {view.meta.provider}
          {view.meta.project ? ` · ${view.meta.project}` : " · no project"}
          {` · ${view.inputTokens.toLocaleString("en")} in / ${view.outputTokens.toLocaleString("en")} out`}
        </p>
        <p className={styles.run} aria-label="Run">
          {run.run ? (
            <>
              Run <code>{run.run}</code>: {run.journey ?? "no journey"} · {run.stage ?? "no stage"} · {PHASE[run.phase]}
              {run.paused ? " · paused" : ""}
            </>
          ) : (
            "No run has begun"
          )}
        </p>
      </header>
      <div className={styles.items} ref={itemsRef}>
        {view.items.map((item, index) => (
          <Item key={index} item={item} onAnswer={onAnswer} />
        ))}
      </div>
      <footer className={styles.composer}>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <textarea
          className={styles.input}
          aria-label="Message"
          value={draft}
          placeholder={view.turnRunning ? "The agent is working…" : "Message the main agent"}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !view.turnRunning) send();
          }}
        />
        {view.turnRunning ? (
          <button type="button" className={`${styles.button} ${styles.stop}`} onClick={onStop}>
            Stop
          </button>
        ) : (
          <button type="button" className={`${styles.button} ${styles.primary}`} onClick={send} disabled={!draft.trim()}>
            Send
          </button>
        )}
      </footer>
    </div>
  );
}
