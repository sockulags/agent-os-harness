import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { MainAgentChoice } from "@/contracts/MainAgentChoice";
import type { ThreadView } from "@/contracts/ThreadView";
import type { ProjectApi } from "@/pages/ProjectButton";
import { FilesContext, type ThreadFiles } from "./context";
import type { FilePaneProps } from "./FilePane";
import { useAddons } from "@/addons/useAddons";
import { inFolder, isText } from "./paths";

// The editor is large, and most threads never open a file.
const FilePane = lazy(() => import("./FilePane"));

interface Options {
  view: ThreadView;
  api?: ProjectApi;
  agents?: MainAgentChoice[];
  field: { draft: string; setDraft(text: string): void; focus(): void };
  send(text: string): void | Promise<boolean>;
  /** Makes room: only one panel stands beside the conversation. */
  onOpen(): void;
}

export function useFilePane({ view, api, agents, field, send, onOpen }: Options) {
  const { id: thread, project, provider } = view.meta;
  const { on } = useAddons();
  const files = project ? api?.files : undefined;
  const [target, setTarget] = useState<FilePaneProps["target"] | undefined>(undefined);
  const latest = useRef({ field, send, onOpen });
  useEffect(() => { latest.current = { field, send, onOpen }; });
  const open = useCallback((next: FilePaneProps["target"]) => { latest.current.onOpen(); setTarget(next); }, []);
  const close = useCallback(() => setTarget(undefined), []);
  const names = agents?.filter(({ available }) => available).map((agent) => agent.provider).join(" ") ?? "";
  const context = useMemo<ThreadFiles | null>(() => files && project ? {
    open: (path, line, shown) => open({ path, line, shown }),
    editable: (path) => isText(path) || on.some((addon) => addon.opener?.opens(path)) ? inFolder(project, path) : null,
    special: (path) => on.some((addon) => addon.file?.shows(path)),
    list: () => files.list(thread),
    agents: names.split(" ").filter(Boolean),
  } : null, [files, project, thread, names, open, on]);
  useEffect(() => {
    if (!files) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "p") return;
      event.preventDefault();
      open(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [files, open]);
  const pane = files && project && target !== undefined && (
    <Suspense fallback={null}>
      <FilePane key={thread} thread={thread} folder={project} api={files} onThreadChanged={api?.onThreadChanged} target={target}
        agents={context!.agents} main={provider} open={open} close={close}
        changed={async () => (await api?.threadChanges?.(thread, null))?.files.filter(({ kind }) => kind !== "deleted").map(({ path }) => path) ?? []}
        send={async (text) => (await latest.current.send(text)) !== false}
        attach={(reference) => {
          const { field } = latest.current;
          field.setDraft(field.draft + (!field.draft || /\s$/.test(field.draft) ? "" : " ") + reference + " ");
          // On a small window the panel covers the message box.
          if (window.matchMedia?.("(max-width: 56rem)").matches) close();
          field.focus();
        }} />
    </Suspense>
  );
  return { pane, close, pick: files && project ? () => open(null) : undefined, wrap: (children: ReactNode) => <FilesContext.Provider value={context}>{children}</FilesContext.Provider> };
}
