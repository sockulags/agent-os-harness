import { read, write } from "./localDraft";
import { recoverFollowUps } from "./RecoveredFollowUps";

const key = "harness.new.starting";
type Note = { request: string; text: string };

function notes(): Record<string, Note> {
  try {
    const data = JSON.parse(read(key));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch { /* No launch pending. */ }
  return {};
}

// Before the host assigns a thread id, preserve notes by launch, never by selection.
export function remember(token: string, request: string, text: string) {
  const all = notes();
  if (text) all[token] = { request, text };
  else delete all[token];
  write(key, Object.keys(all).length ? JSON.stringify(all) : "");
}

export function recoverLaunches() {
  for (const note of Object.values(notes())) {
    if (typeof note?.request === "string" && typeof note.text === "string")
      recoverFollowUps(note.request, note.text);
  }
  write(key, "");
}
