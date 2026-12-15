import { useSyncExternalStore } from "react";
import { Textarea } from "@/components/ui/textarea";
import { read, write } from "./localDraft";

type Recovery = { request: string; text: string };
const key = "harness.new.recoveredFollowUps";
const snapshot = () => read(key);
function subscribe(refresh: () => void) {
  window.addEventListener(key, refresh);
  return () => window.removeEventListener(key, refresh);
}

function entries(raw: string): Recovery[] {
  try {
    const data: unknown = JSON.parse(raw || "[]");
    return Array.isArray(data) ? data.filter(row => typeof row?.request === "string" && typeof row.text === "string") : [];
  } catch {
    return [];
  }
}

function save(items: Recovery[]) {
  write(key, items.length ? JSON.stringify(items) : "");
  window.dispatchEvent(new Event(key));
}

// A failed checkout has no thread ID. Never attach these notes to whichever draft is open now.
export function recoverFollowUps(request: string, text: string) {
  if (text) save([...entries(snapshot()), { request, text }]);
}

export function RecoveredFollowUps() {
  const items = entries(useSyncExternalStore(subscribe, snapshot));
  if (!items.length) return null;
  return <div className="mx-auto w-full max-w-3xl space-y-2 overflow-auto px-5 pt-4 sm:px-8">
    {items.map(({ request, text }, index) => (
      <div key={index} className="space-y-1">
        <div className="flex items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 truncate" title={request}>Unsent follow-ups for {request || "a failed start"}</span>
          <button type="button" className="underline" onClick={() => save(items.filter((_, i) => i !== index))}>Dismiss</button>
        </div>
        <Textarea aria-label="Recovered follow-ups" value={text} onChange={event => {
          save(items.map((item, i) => i === index ? { ...item, text: event.target.value } : item));
        }} />
      </div>
    ))}
  </div>;
}
