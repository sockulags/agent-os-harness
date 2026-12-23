import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { read, write } from "./localDraft";
import { appendDraft } from "./ThreadNavigation";

type Message = { text: string; alternate: boolean };
type Batch = { messages: Message[]; attempted: boolean };
type Send = (id: string, text: string, alternate: boolean) => Promise<void>;
const key = (id: string) => "harness.thread." + id + ".launch";
const sending = new Set<string>();

function save(id: string, batch: Batch) {
  write(key(id), batch.messages.length ? JSON.stringify(batch) : "");
  window.dispatchEvent(new Event(key(id)));
}

function load(raw: string): Batch | null {
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value.messages) && value.messages.every((m: Message) =>
      typeof m?.text === "string" && typeof m.alternate === "boolean") ? value : null;
  } catch {
    return null;
  }
}

// Only the live launch can drain automatically. After reload or rejection the user
// must inspect the first delivery before anything behind it can leave the webview.
export async function deliver(id: string, messages: Message[], send: Send, fail: (e: unknown) => void) {
  if (!messages.length) return;
  const previous = read(key(id));
  if (previous || sending.has(id)) {
    appendDraft(id, messages.map(m => m.text).join("\n\n"), true);
    return;
  }
  sending.add(id);
  const batch = { messages, attempted: true };
  try {
    while (messages.length) {
      save(id, batch);
      const first = messages[0]!;
      await send(id, first.text, first.alternate);
      messages.shift();
    }
  } catch (error) {
    fail(error);
  } finally {
    sending.delete(id);
    save(id, batch);
  }
}

export function useLaunchDelivery(id: string, send: (text: string, files: [], other?: boolean) => void | Promise<boolean>) {
  const snapshot = useSyncExternalStore(listener => {
    window.addEventListener(key(id), listener);
    return () => window.removeEventListener(key(id), listener);
  }, () => (sending.has(id) ? "busy" : read(key(id))));
  if (!snapshot) return null;
  if (snapshot === "busy") return <p role="status" className="text-sm">Sending follow-ups in order…</p>;
  const batch = load(snapshot);
  if (!batch?.messages.length) return <p role="alert">Cannot read the saved follow-ups. Check the conversation before continuing.</p>;
  const saved = batch;
  const first = saved.messages[0]!;
  const later = batch.messages.slice(1);
  const current = () => !sending.has(id) && read(key(id)) === snapshot;
  function take(edit: boolean) {
    if (!current()) return;
    if (edit) appendDraft(id, saved.messages.map(m => m.text).join("\n\n"), true);
    save(id, { messages: edit ? [] : later, attempted: false });
  }
  async function sendOne() {
    if (!current()) return;
    sending.add(id);
    save(id, { ...saved, attempted: true });
    let accepted = false;
    try {
      accepted = (await send(first.text, [], first.alternate)) === true;
    } catch {
      // A transport failure can come after the command reached the host.
    } finally {
      sending.delete(id);
      save(id, { messages: accepted ? later : saved.messages, attempted: !accepted });
    }
  }
  return <section className="rounded-xl border p-3 text-sm" aria-label="Launch follow-ups">
    <strong>{batch.attempted ? "May already have been sent · Check the thread first" : "Unsent follow-up"}</strong>
    <ol className="my-2 max-h-32 overflow-auto">
      {batch.messages.map((m, i) => <li key={i} className="whitespace-pre-wrap wrap-anywhere">
        {i + 1}. {m.text} {m.alternate && <small>· Sent the other way</small>}
      </li>)}
    </ol>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" onClick={sendOne}>{batch.attempted ? "Send the first again" : "Send the first"}</Button>
      <Button size="sm" variant="outline" onClick={() => take(false)}>{batch.attempted ? "Already received" : "Discard the first"}</Button>
      <Button size="sm" variant="ghost" onClick={() => take(true)}>Move all to draft</Button>
    </div>
  </section>;
}
