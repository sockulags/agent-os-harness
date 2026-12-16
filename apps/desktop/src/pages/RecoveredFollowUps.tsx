import { useSyncExternalStore } from "react";
import { Textarea } from "@/components/ui/textarea";
import { read, write } from "./localDraft";

export type Note = {
  request: string;
  text: string;
  messages?: { text: string; alternate: boolean }[];
  token?: string;
};
const key = "harness.new.recoveredFollowUps";
const snapshot = () => read(key);
function subscribe(refresh: () => void) {
  window.addEventListener(key, refresh);
  return () => window.removeEventListener(key, refresh);
}

function validMessages(value: Note["messages"]) {
  return Array.isArray(value) && value.every(m => typeof m?.text === "string" && typeof m.alternate === "boolean");
}

function entries(raw: string): Note[] {
  try {
    const data: unknown = JSON.parse(raw || "[]");
    return Array.isArray(data) ? data.filter(row => typeof row?.request === "string" && typeof row.text === "string" &&
      (row.messages === undefined || validMessages(row.messages))) : [];
  } catch {
    return [];
  }
}

function save(items: Note[]) {
  write(key, items.length ? JSON.stringify(items) : "");
  window.dispatchEvent(new Event(key));
}

// A failed checkout has no thread ID. Never attach these notes to whichever draft is open now.
export function recoverFollowUps(request: string, text: string, messages: Note["messages"] = [], token?: string) {
  const prior = entries(snapshot());
  if (token && prior.some(item => item.token === token)) return;
  if (validMessages(messages) && (text || messages.length)) save([...prior, { request, text, messages, token }]);
}

export function RecoveredFollowUps() {
  const items = entries(useSyncExternalStore(subscribe, snapshot));
  if (!items.length) return null;
  return <div className="mx-auto w-full max-w-3xl space-y-2 overflow-auto px-5 pt-4 sm:px-8">
    {items.map(({ request, text, messages }, index) => (
      <div key={index} className="space-y-1">
        <div className="flex items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 truncate" title={request}>Unsent follow-ups for {request || "a failed start"}</span>
          <button type="button" className="underline" onClick={() => save(items.filter((_, i) => i !== index))}>Dismiss</button>
        </div>
        {messages?.map((message, n) => <label key={n} className="block text-xs">
          Follow-up {n + 1} · {message.alternate ? "Alternate delivery" : "Normal delivery"}
          <Textarea value={message.text} onChange={event => {
            const updated = messages.map((m, j) => j === n ? { ...m, text: event.target.value } : m);
            save(items.map((item, i) => i === index ? { ...item, messages: updated } : item));
          }} />
        </label>)}
        <Textarea aria-label="Recovered follow-ups" placeholder="Unsent draft" value={text} onChange={event => {
          save(items.map((item, i) => i === index ? { ...item, text: event.target.value } : item));
        }} />
      </div>
    ))}
  </div>;
}
