import { read, write } from "./localDraft";
import { recoverFollowUps, type Note } from "./RecoveredFollowUps";

const key = "harness.new.starting";

function notes(): Record<string, Note> {
  try {
    const data = JSON.parse(read(key));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch { /* No launch pending. */ }
  return {};
}

// Before the host assigns a thread id, preserve notes by launch, never by selection.
export function remember(token: string, request: string, text: string, messages: Note["messages"] = []) {
  const all = notes();
  if (text || messages.length) all[token] = { request, text, messages };
  else delete all[token];
  write(key, Object.keys(all).length ? JSON.stringify(all) : "");
}

export function recoverLaunches() {
  for (const [token, note] of Object.entries(notes())) {
    if (typeof note?.request === "string" && typeof note.text === "string")
      recoverFollowUps(note.request, note.text, note.messages, token);
  }
  write(key, "");
}
