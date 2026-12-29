import { createContext, lazy, Suspense, useCallback, useContext, useMemo, useState } from "react";
import { IconFileText, IconMarkdown, IconPresentation } from "@tabler/icons-react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Library } from "./library";
import { kinds, names, parseSource, titleOf, type Content, type Kind } from "./model";

const Studio = lazy(() => import("./Studio"));
const icons = { docs: IconFileText, slides: IconPresentation, md: IconMarkdown };
const colors = { docs: "text-blue-600 dark:text-blue-400", slides: "text-orange-600 dark:text-orange-400", md: "text-primary" };
const active = { docs: "bg-blue-500/10", slides: "bg-orange-500/10", md: "bg-primary/10" };

export function Mark({ kind }: { kind: Kind }) {
  const Icon = icons[kind];
  return <Icon aria-hidden className={"size-5 shrink-0 " + colors[kind]} />;
}

export function useStudio(hideDrawer: (open: boolean) => void) {
  const [library, setLibrary] = useState<Library | null>(null);
  const [id, select] = useState<string | null>(null);
  const close = useCallback(() => select(null), []);
  const links = useMemo(() => ({
    kind: id ? library?.get(id)?.content.kind : undefined,
    open: (kind: Kind, content?: Content) => {
      hideDrawer(false);
      const store = library ?? new Library();
      if (!library) setLibrary(store);
      select(content ? store.create(content) : store.recent(kind));
    },
  }), [library, id, hideDrawer]);
  return { library, id, select, close, links };
}

export const Editors = createContext<ReturnType<typeof useStudio>["links"] | null>(null);

export function EditorLinks() {
  const links = useContext(Editors);
  if (!links) return null;
  return <div role="group" aria-label="Editors" className="mt-1 grid grid-cols-3 gap-1">
    {kinds.map(kind => <button key={kind} aria-pressed={kind === links.kind}
      title={kind === "md" ? "Markdown" : names[kind]} onClick={() => links.open(kind)}
      className={"flex flex-col items-center gap-0.5 rounded-lg py-2 text-xs font-medium " +
        (kind === links.kind ? active[kind] : "hover:bg-foreground/5")}>
      <Mark kind={kind} />{names[kind]}
    </button>)}
  </div>;
}

export function DocumentCard({ source, fallback }: { source: string; fallback: React.ReactNode }) {
  const links = useContext(Editors);
  const content = useMemo(() => parseSource(source), [source]);
  if (!links || !content) return fallback;
  return <button className="flex items-center gap-3 rounded-xl border bg-background p-3 text-left hover:border-primary"
    onClick={() => links.open(content.kind, content)}>
    <Mark kind={content.kind} />
    <span className="min-w-0 flex-1 truncate font-medium">{titleOf(content)}</span>
    <span className="shrink-0 text-sm text-primary">Open in {names[content.kind]} →</span>
  </button>;
}

export function StudioPanel({ state, children, ...props }: { state: ReturnType<typeof useStudio>; children: React.ReactNode } &
  Omit<React.ComponentProps<typeof Studio>, "library" | "id" | "select" | "close">) {
  const { library, id, select, close } = state;
  return <>
    {id && library && <ErrorBoundary name="The editor" resetKey={id} report={props.api.reportUiError}>
      <Suspense fallback={<div role="status" className="m-auto">Opening editor…</div>}>
        <Studio key={id} library={library} id={id} select={select} close={close} {...props} />
      </Suspense>
    </ErrorBoundary>}
    {/* Keep in-flight conversations and their composer mounted. */}
    <div className={id ? "hidden" : "flex min-h-0 flex-1 flex-col"} inert={!!id}>{children}</div>
  </>;
}

export function MarkdownCopy({ code, file }: { code: string; file?: string | null }) {
  const links = useContext(Editors);
  return links && <button className="shrink-0 rounded px-1.5 py-0.5 hover:text-foreground"
    onClick={() => links.open("md", { kind: "md", title: file ?? "", body: code })}>Open in MD</button>;
}
