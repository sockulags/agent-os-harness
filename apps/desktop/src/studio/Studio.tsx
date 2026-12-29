import { lazy, Suspense, useRef, useState, useSyncExternalStore } from "react";
import { IconCheck, IconChevronDown, IconCopy, IconFileImport, IconPlus, IconTrash, IconUpload, IconX } from "@tabler/icons-react";
import { message } from "@/lib/utils";
import { AgentBar, type Connection } from "./AgentBar";
import { Mark } from "./entry";
import type { Library } from "./library";
import { convert } from "./convert";
import { blank, empty, kinds, names, parseSource, titleOf, type Content } from "./model";
import { Slides } from "./Slides";
import { MarkdownEditor } from "./MarkdownEditor";
import "./studio.css";

const Docs = lazy(() => import("./Docs"));
type Props = Connection & { library: Library; id: string; select(id: string): void; close(): void; frame: boolean };

export default function Studio({ library, id, select, close, frame, ...connection }: Props) {
  const draft = useSyncExternalStore(library.subscribe, () => library.get(id));
  const [menu, setMenu] = useState<"library" | "export" | "delete" | null>(null);
  const [error, setError] = useState("");
  const [original, setOriginal] = useState(false);
  const [working, setWorking] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  if (!draft) return null;
  const { content, proposal } = draft;
  const showing = !original && proposal ? proposal : content;
  const { kind } = content;
  const update = (next: Content) => library.patch(id, { content: next });
  const create = (next: Content) => select(library.create(next));
  const saved = !library.unsaved.has(id);
  const exportAs = kind === "slides" ? "pptx" : kind === "docs" ? "docx" : "md";

  async function download(format: string) {
    setMenu(null);
    setError("");
    setWorking(true);
    try {
      const { saveFile } = await import("./export");
      await saveFile(showing, format);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setWorking(false);
    }
  }

  async function importFile(input: File) {
    setMenu(null);
    try {
      const body = await input.text();
      const next = kind === "slides" ? parseSource(body) : { kind, title: input.name.replace(/\.[^.]+$/, ""), body };
      if (!next || next.kind !== kind) throw new Error("Choose a Squad slides JSON file.");
      create(next);
    } catch (failure) { setError(message(failure)); }
  }

  function accept(next: Content) {
    // Preserve all manual changes, including edits made while waiting for the agent.
    if (!empty(content) || content.title) {
      const copy = library.create({ ...content, title: titleOf(content) + " · Before edit" });
      if (library.unsaved.has(copy)) {
        library.remove(copy);
        setError("Could not save your original. Export the proposal or free some space first.");
        return;
      }
    }
    library.patch(id, { content: next, proposal: undefined });
    setOriginal(false);
  }

  return <section className="studio" aria-label={names[kind] + " editor"}
    onKeyDown={event => {
      if (event.key === "Escape") {
        if (menu) setMenu(null);
        else close();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") event.preventDefault();
      if (event.key === "Escape" || !event.ctrlKey && !event.metaKey ||
        ["b", "k", "s"].includes(event.key.toLowerCase())) event.stopPropagation();
    }}>
    <header className={"studio-head " + (frame ? "studio-frame pr-36" : "pr-2")} data-tauri-drag-region>
      <Mark kind={kind} />
      <input aria-label="Document name" value={showing.title} placeholder={titleOf(showing)} readOnly={!!proposal}
        style={{ width: Math.min(42, Math.max(9, titleOf(showing).length + 2)) + "ch" }}
        onChange={event => update({ ...content, title: event.target.value })} />
      <button title="Open, import or manage" aria-label="Document library" aria-expanded={menu === "library"}
        onClick={() => setMenu("library")}><IconChevronDown /></button>
      <button title="New" aria-label={"New " + names[kind]} onClick={() => create(blank(kind))}><IconPlus /></button>
      {saved && <span className="save-label" title="Saved on this device"><IconCheck /> Saved</span>}
      <span className="grow" data-tauri-drag-region />
      <button className="outlined" disabled={working} aria-label="Export" title={"Export ." + exportAs}
        onClick={() => kind === "md" ? void download("md") : setMenu("export")}><IconUpload /><span>Export</span></button>
      <button aria-label="Close editor" title="Close editor (Esc)" onClick={close}><IconX /><span>Close</span></button>
    </header>
    {menu && <>
      <button aria-label="Dismiss menu" className="studio-dismiss" onClick={() => setMenu(null)} />
      <div className={"studio-menu " + (menu === "export" ? "right-3" : "left-3")}>
        {menu === "export" ? <>
          <button onClick={() => void download(exportAs)}>{kind === "docs" ? "Word (.docx)" : "PowerPoint (.pptx)"}</button>
          <button onClick={() => void download(kind === "docs" ? "md" : "json")}>
            {kind === "docs" ? "Markdown (.md)" : "Squad slides (.json)"}</button>
        </> : menu === "delete" ? <>
          <p>Delete “{titleOf(content)}” from this device?</p>
          <button className="text-destructive" onClick={() => {
            if (library.remove(id)) select(library.recent(kind));
            else setError("Could not delete the saved draft.");
            setMenu(null);
          }}>Delete permanently</button>
          <button onClick={() => setMenu(null)}>Cancel</button>
        </> : <>
          <button onClick={() => file.current?.click()}><IconFileImport /> Import {kind === "slides" ? "Squad slides" : "Markdown"}</button>
          <button onClick={() => create({ ...showing, title: titleOf(showing) + " · Copy" })}><IconCopy /> Duplicate</button>
          {kinds.filter(other => other !== kind).map(other =>
            <button key={other} onClick={() => create(convert(showing, other))}>
              <Mark kind={other} /> {other === "slides" ? "Create slides from headings" : "Copy to " + names[other]}
            </button>)}
          <button onClick={() => setMenu("delete")}><IconTrash /> Delete</button>
          <p className="border-t text-muted-foreground">{names[kind]} on this device</p>
          {library.list(kind).map(item => <button key={item.id} aria-current={id === item.id} onClick={() => {
            library.patch(item.id, {});
            select(item.id);
            setMenu(null);
          }}><Mark kind={kind} /><span className="truncate">{titleOf(item.content)}</span>
            {(item.proposal || item.pending) && <span className="text-primary">Agent</span>}</button>)}
        </>}
      </div>
    </>}
    <input hidden ref={file} type="file" accept={kind === "slides" ? ".json" : ".md,.markdown,.txt"}
      onChange={event => {
        const picked = event.target.files?.[0];
        if (picked) void importFile(picked);
        event.target.value = "";
      }} />
    {!saved && <p role="alert" className="px-4 text-destructive">Only in memory. Export your work before leaving this window.</p>}
    {error && <p role="alert" className="px-4 text-destructive">{error} <button onClick={() => setError("")}>Dismiss</button></p>}
    {proposal && <div className="studio-review">
      <strong>{original ? "Your draft" : "Agent proposal"}</strong>
      <button onClick={() => setOriginal(!original)}>{original ? "View proposal" : "View original"}</button>
      <button onClick={() => { library.patch(id, { proposal: undefined }); setOriginal(false); }}>Discard</button>
      <button className="primary" onClick={() => accept(proposal)}>Use proposal</button>
    </div>}
    <Suspense fallback={<p className="m-auto">Opening document…</p>}>
      {showing.kind === "slides"
        ? <Slides key={proposal ? String(original) : "editor"} deck={showing} update={update} locked={!!proposal} />
        : showing.kind === "docs"
          ? <Docs key={proposal ? String(original) : "editor"} body={showing.body}
              change={body => update({ ...showing, body })} locked={!!proposal} />
          : <MarkdownEditor body={showing.body} change={body => update({ ...showing, body })} locked={!!proposal} />}
    </Suspense>
    {!proposal && <AgentBar {...connection} draft={draft} library={library} />}
  </section>;
}
