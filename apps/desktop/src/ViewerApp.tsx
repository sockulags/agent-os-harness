import { useEffect, useMemo, useState } from "react";
import type { Api } from "./api";
import type { ViewerRequest } from "./contracts/ViewerRequest";
import { AnnotationContext } from "./components/annotate";
import { Diagram } from "./components/diagram";
import { FileViewer, previewKind } from "./components/file-viewer";
import { MediaContext, Viewer, type MediaActions } from "./components/media";
import { RenderContext, RenderFrame } from "./components/render-frame";
import { ResultWindows } from "./components/thread-results";
import { InViewer } from "./components/viewer-context";
import { useThreadMedia } from "./useThreadMedia";

type Props = { api: Api; request: ViewerRequest; close(): void };

function Result({ request, media, close }: Omit<Props, "api"> & { media: MediaActions }) {
  const { content, title } = request;
  switch (content.type) {
    case "page":
      return <RenderFrame id={content.id} title={title} full onClose={close} />;
    case "file": {
      const kind = previewKind(content.path);
      if (!kind) return <p role="alert">This file cannot be previewed.</p>;
      return <FileViewer path={content.path} name={title} kind={kind} media={media} onClose={close} />;
    }
    case "gallery":
      return <Viewer files={content.files} start={content.start} total={content.total} onClose={close} />;
    case "diagram":
      return <Diagram language={content.language} source={content.source} standalone={close} />;
  }
}

/** A separate WebView owns this result. Never restore drafts, launch agents or subscribe to threads here. */
export function ViewerApp({ api, request, close }: Props) {
  const [error, setError] = useState("");
  const files = useThreadMedia(api, setError);
  const { thread, tableRows } = request;
  const { viewerAnnotation } = api;
  const media = useMemo(() => ({ ...files, tableRows, thumbnails: 6 }), [files, tableRows]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && !document.querySelector("dialog[open]")) close();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [close]);
  return (
    <InViewer.Provider value>
      <RenderContext.Provider value={{
        thread, src: api.renderSrc, maxHeight: 1200,
        log: (id, lines) => void api.renderLog(thread, id, lines).catch((e: unknown) => setError(String(e))),
      }}>
        <MediaContext.Provider value={media}>
          <AnnotationContext.Provider value={viewerAnnotation ? async (file, note) => {
            const saved = await api.saveAttachment(file);
            await viewerAnnotation(saved, note);
          } : null}>
            <main className="flex h-screen min-w-0 flex-col overflow-hidden bg-background text-foreground">
              {error && <p role="alert" className="shrink-0 p-2 text-sm text-destructive">{error}</p>}
              <ResultWindows api={api} thread={thread} tableRows={tableRows} onError={setError}>
                <Result request={request} media={media} close={close} />
              </ResultWindows>
            </main>
          </AnnotationContext.Provider>
        </MediaContext.Provider>
      </RenderContext.Provider>
    </InViewer.Provider>
  );
}
