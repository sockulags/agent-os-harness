import type { ThreadMode } from "../contracts/ThreadMode";
import type { Trust } from "../contracts/Trust";
import type { FolderEntry } from "../contracts/FolderEntry";
import type { MediaFile } from "../contracts/MediaFile";
import type { Pending } from "@/components/media";
import { read, write } from "./localDraft";

type NewDraft = {
  trust: Trust;
  mode?: ThreadMode;
  project: FolderEntry | null;
  message: string;
  provider: string | null;
  models: Record<string, string>;
  files: MediaFile[];
};

const newKey = "harness.new.draft";
const nullable = (value: unknown) => value === null || typeof value === "string";

function isFile(value: MediaFile) {
  return value && typeof value.path === "string" && typeof value.bytes === "number" &&
    ["image", "video", "file"].includes(value.kind);
}

export function recoverNew(): NewDraft | null {
  try {
    const data: NewDraft = JSON.parse(read(newKey));
    const { project, message, provider, models, files } = data;
    if (typeof message !== "string" || !nullable(provider) || !models ||
      !Object.values(models).every(value => typeof value === "string") ||
      !Array.isArray(files) || !files.every(isFile)) return null;
    if (project !== null && (typeof project.name !== "string" || typeof project.path !== "string" ||
      typeof project.repo !== "boolean" || !nullable(project.branch))) return null;
    if (data.mode !== undefined && data.mode !== "work" && data.mode !== "explore") return null;
    if (!["standard", "ask", "full"].includes(data.trust)) data.trust = "ask";
    return data;
  } catch {
    return null;
  }
}

export function saveNew(draft: NewDraft) {
  write(newKey, draft.message || draft.files.length || draft.project ? JSON.stringify(draft) : "");
}

const cleared = new EventTarget();

export function onNewCleared(reset: () => void) {
  cleared.addEventListener("clear", reset);
  return () => cleared.removeEventListener("clear", reset);
}

export function clearNew(sent: string) {
  if (!sent || read(newKey) !== sent) return;
  write(newKey, "");
  cleared.dispatchEvent(new Event("clear"));
}

export function pendingFiles(files: MediaFile[], src: (path: string) => string): Pending[] {
  return files.map(file => ({ file, preview: src(file.path) }));
}

export function loadFiles(id: string, src: (path: string) => string): Pending[] {
  try {
    const saved = read("harness.thread." + id + ".attachments");
    if (!saved) return [];
    const files: MediaFile[] = JSON.parse(saved);
    return Array.isArray(files) ? pendingFiles(files.filter(isFile), src) : [];
  } catch {
    return [];
  }
}

export function saveFiles(id: string, pending: Pending[]) {
  write("harness.thread." + id + ".attachments", pending.length ? JSON.stringify(pending.map(entry => entry.file)) : "");
}
