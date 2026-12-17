import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ViewerAnnotation } from "../contracts/ViewerAnnotation";
import type { MediaFile } from "../contracts/MediaFile";
import { loadFiles, pendingFiles, saveFiles } from "./composeState";
import { read, write } from "./localDraft";
import { appendDraft } from "./ThreadNavigation";

const changed = "harness-thread-files";
const saves = new Map<string, number>();

function notify(id: string, preview?: { path: string; file: File }) {
  window.dispatchEvent(new CustomEvent(changed, { detail: { id, preview } }));
}

// A completed request may outlive its composer, or a new one may already be open.
function merge(id: string, files: MediaFile[], preview?: File) {
  if (!files.length) return;
  const known = loadFiles(id, () => "");
  const paths = new Set(known.map(entry => entry.file.path));
  const added = files.filter(file => {
    if (paths.has(file.path)) return false;
    paths.add(file.path);
    return true;
  });
  saveFiles(id, [...known, ...pendingFiles(added, () => "")]);
  notify(id, preview && added[0] ? { path: added[0].path, file: preview } : undefined);
}

export function receiveAnnotation({ thread, file, note }: ViewerAnnotation) {
  merge(thread, [file]);
  if (note) appendDraft(thread, note);
}

export function useThreadFiles(id: string, src: (path: string) => string, attach: (file: File) => Promise<MediaFile>) {
  const [pending, setPending] = useState(() => loadFiles(id, src));
  const [saving, setSaving] = useState(() => saves.has(id));
  const errorKey = "harness.thread." + id + ".attachmentError";
  const [attachError, setAttachError] = useState(() => read(errorKey));
  const previews = useRef(new Map<string, string>());
  useLayoutEffect(() => {
    const urls = previews.current;
    function refresh(event?: Event) {
      if (event instanceof CustomEvent) {
        if (event.detail.id !== id) return;
        const preview = event.detail.preview;
        if (preview) urls.set(preview.path, URL.createObjectURL(preview.file));
      }
      const entries = loadFiles(id, path => urls.get(path) ?? src(path));
      for (const [path, url] of urls) {
        if (entries.some(entry => entry.file.path === path)) continue;
        URL.revokeObjectURL(url);
        urls.delete(path);
      }
      setPending(previous => !entries.length && !previous.length ? previous : entries);
      setSaving(saves.has(id));
      setAttachError(read(errorKey));
    }
    refresh();
    window.addEventListener(changed, refresh);
    return () => {
      window.removeEventListener(changed, refresh);
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, [id, src, errorKey]);

  const save = useCallback(async (file: File, note = "") => {
    saves.set(id, (saves.get(id) ?? 0) + 1);
    notify(id);
    try {
      const saved = await attach(file);
      merge(id, [saved], saved.kind === "image" ? file : undefined);
      if (note) appendDraft(id, note);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      write(errorKey, [read(errorKey), file.name + ": " + message].filter(Boolean).join("\n"));
      throw reason;
    } finally {
      const remaining = (saves.get(id) ?? 1) - 1;
      if (remaining) saves.set(id, remaining);
      else saves.delete(id);
      notify(id);
    }
  }, [attach, id, errorKey]);

  function remove(path?: string) {
    saveFiles(id, path ? loadFiles(id, src).filter(entry => entry.file.path !== path) : []);
    notify(id);
  }
  function acknowledge() {
    write(errorKey, "");
    notify(id);
  }
  function attachFiles(files: File[]) {
    for (const file of files) void save(file).catch(() => {});
  }
  return { pending, saving, save, attachFiles, attachError, acknowledge, remove, restore: (files: MediaFile[]) => merge(id, files) };
}
