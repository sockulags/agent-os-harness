import { useEffect, useRef, useState } from "react";

import type { ThreadItem } from "../contracts/ThreadItem";
import type { ThreadView } from "../contracts/ThreadView";
import type { WorkerRow } from "../contracts/WorkerRow";
import styles from "./ThreadPage.module.css";

interface Props {
  view: ThreadView;
  onSend(message: string): void;
  onStop(): void;
  onAnswer(card: string, answer: string): void;
  onStopWorker(worker: string): void;
  onUndoSetting(change: number): void;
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

/** `{"path":"a.md"}` reads as `a.md`: the values, without the JSON around them. */
function argumentsLine(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return short(
        Object.values(parsed as Record<string, unknown>)
          .map((value) => (typeof value === "string" ? value : JSON.stringify(value)))
          .join(" · "),
        80,
      );
    }
  } catch {
    // Not JSON: shown as it is.
  }
  return short(text, 80);
}

const TRUST: Record<ThreadView["meta"]["trust"], string> = {
  ask: "asks before every change",
  standard: "asks before risky commands",
  full: "asks nothing",
};

/** `"a"` reads as a, and a missing value as unset. */
function settingValue(json: string | null): string {
  if (json === null) return "unset";
  return short(json.startsWith('"') ? (JSON.parse(json) as string) : json, 60);
}

interface ItemProps {
  item: ThreadItem;
  onAnswer: Props["onAnswer"];
  onUndo?: Props["onUndoSetting"];
}

function Item({ item, onAnswer, onUndo }: ItemProps) {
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
              {item.tool} {argumentsLine(item.arguments)}
            </span>
          </summary>
          <pre className={styles.result}>{item.result}</pre>
        </details>
      );
    case "activity":
      return (
        <details className={styles.activity} data-kind="activity">
          <summary className={styles.activitySummary}>{item.summary}</summary>
          <div className={styles.steps}>
            {item.steps.map((step, index) => (
              <Item key={index} item={step} onAnswer={onAnswer} onUndo={onUndo} />
            ))}
          </div>
        </details>
      );
    case "turn":
      return (
        <details className={styles.turn} data-kind="turn">
          <summary className={styles.turnSummary}>{item.summary}</summary>
          <div className={styles.turnItems}>
            {item.items.map((inner, index) => (
              <Item key={index} item={inner} onAnswer={onAnswer} onUndo={onUndo} />
            ))}
          </div>
        </details>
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
    case "setting": {
      const { change, undoneBy } = item;
      return (
        <div className={styles.setting} role="note" aria-label={`Setting ${change.key} changed`}>
          <div className={styles.settingHead}>
            <span className={styles.lineKind}>setting</span>
            <span className={styles.lineText}>
              {change.undoes === null ? (
                <>
                  <code>{change.key}</code> {settingValue(change.before)} → {settingValue(change.after)}
                </>
              ) : (
                <>
                  Undid change {change.undoes}: <code>{change.key}</code> is {settingValue(change.after)} again
                </>
              )}
            </span>
            {change.undoes === null && undoneBy === null && onUndo ? (
              <button type="button" className={styles.button} onClick={() => onUndo(change.id)}>
                Undo
              </button>
            ) : null}
            {undoneBy !== null ? <span className={styles.lineStatus}>undone</span> : null}
          </div>
          {change.undoes === null ? <p className={styles.settingReason}>{change.reason}</p> : null}
        </div>
      );
    }
  }
}

const STATE: Record<WorkerRow["state"], string> = {
  queued: "queued",
  running: "running",
  done: "done",
  failed: "failed",
  stopped: "stopped",
};

function files(count: number): string {
  return count === 1 ? "1 file changed" : `${count} files changed`;
}

function Worker({
  worker,
  open,
  onToggle,
  onStop,
  onAnswer,
}: {
  worker: WorkerRow;
  open: boolean;
  onToggle(): void;
  onStop(): void;
  onAnswer: Props["onAnswer"];
}) {
  const live = worker.state === "queued" || worker.state === "running";
  const label = `${worker.role} ${worker.id} on ${worker.provider}`;
  return (
    <li className={styles.worker} data-state={worker.state}>
      <div className={styles.workerRow}>
        <button type="button" className={styles.workerOpen} aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} ${label}`} onClick={onToggle}>
          <span className={styles.workerRole}>{worker.role}</span>
          <span className={styles.workerProvider}>
            {worker.provider}
            {worker.model ? ` · ${worker.model}` : ""}
          </span>
          <span className={styles.badge} data-state={worker.state}>
            {STATE[worker.state]}
          </span>
          <span className={styles.workerFiles}>{worker.role === "builder" ? files(worker.files.length) : ""}</span>
        </button>
        {live && (
          <button type="button" className={`${styles.button} ${styles.small}`} aria-label={`Stop ${label}`} onClick={onStop}>
            Stop
          </button>
        )}
      </div>
      {open && (
        <div className={styles.transcript} role="region" aria-label={`Transcript of ${label}`}>
          {worker.items.length === 0 && <p className={styles.answered}>Nothing yet.</p>}
          {worker.items.map((item, index) => (
            <Item key={index} item={item} onAnswer={onAnswer} />
          ))}
          {worker.files.length > 0 && (
            <ul className={styles.fileList} aria-label="Files changed">
              {worker.files.map((file) => (
                <li key={file}>
                  <code>{file}</code>
                </li>
              ))}
            </ul>
          )}
          {worker.report !== null && worker.state !== "done" && <p className={styles.answered}>{worker.report}</p>}
          <p className={styles.meta}>
            {`${worker.inputTokens.toLocaleString("en")} in / ${worker.outputTokens.toLocaleString("en")} out`}
          </p>
        </div>
      )}
    </li>
  );
}

export function ThreadPage({ view, onSend, onStop, onAnswer, onStopWorker, onUndoSetting, error }: Props) {
  const [draft, setDraft] = useState("");
  const [openWorker, setOpenWorker] = useState<string | null>(null);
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
          {view.meta.model ? ` · ${view.meta.model}` : ""}
          {view.meta.thoughtLevel ? ` · thinking ${view.meta.thoughtLevel}` : ""}
          {` · ${TRUST[view.meta.trust]}`}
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
      {view.plan.length > 0 && (
        <details className={styles.plan} aria-label="Task list">
          <summary className={styles.lineKind}>task list · {view.plan.length} steps</summary>
          <ol>
            {view.plan.map((entry, index) => (
              <li key={index}>{entry}</li>
            ))}
          </ol>
        </details>
      )}
      {view.workers.length > 0 && (
        <section className={styles.workers} aria-label="Workers">
          <ul className={styles.workerList}>
            {view.workers.map((worker, index) => {
              const key = `${index}-${worker.id}`;
              return (
                <Worker
                  key={key}
                  worker={worker}
                  open={openWorker === key}
                  onToggle={() => setOpenWorker(openWorker === key ? null : key)}
                  onStop={() => onStopWorker(worker.id)}
                  onAnswer={onAnswer}
                />
              );
            })}
          </ul>
        </section>
      )}
      <div className={styles.items} ref={itemsRef}>
        {view.items.map((item, index) => (
          <Item key={index} item={item} onAnswer={onAnswer} onUndo={onUndoSetting} />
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
