import type { ReactNode } from "react";
import type { Api } from "../api";
import type { ThreadView } from "../contracts/ThreadView";
import { OpenViewer } from "./viewer-context";
import { RenderContext } from "./render-frame";

type Props = {
  api: Api;
  thread: string;
  tableRows: number;
  onError(message: string): void;
  children: ReactNode;
};

// Also covers diagrams inside a Markdown file that is already in its own window.
export function ResultWindows({ api, thread, tableRows, onError, children }: Props) {
  const open = api.openViewer;
  return (
    <OpenViewer.Provider value={open ? async (title, content) => {
      try {
        await open({ thread, title, content, tableRows });
      } catch (error) {
        onError("Could not open a separate window. Showing the result here. " + String(error));
        throw error;
      }
    } : null}>
      {children}
    </OpenViewer.Provider>
  );
}

export function ThreadResults({ api, view, onError, children }: {
  api: Api; view: ThreadView; onError(message: string): void; children: ReactNode;
}) {
  const thread = view.meta.id;
  return (
    <ResultWindows api={api} thread={thread} tableRows={view.tableRows} onError={onError}>
      <RenderContext.Provider value={{
        thread, maxHeight: view.renderMaxHeight, src: api.renderSrc, source: api.renderSource,
        log: (id, lines) => void api.renderLog(thread, id, lines).catch((failure: unknown) =>
          onError(failure instanceof Error ? failure.message : String(failure))),
      }}>
        {children}
      </RenderContext.Provider>
    </ResultWindows>
  );
}
