import { useEffect, useRef, useState } from "react";
import { IconFile } from "@tabler/icons-react";

import { useAddons } from "@/addons/useAddons";
import { ErrorText } from "@/components/page";
import { message } from "@/lib/utils";
import { isText, matchFiles } from "./paths";

const ROWS = 60;

/** Finds a file by name. What the thread changed stands first. */
export function FilePicker({ list, changed, pick }: { list(): Promise<string[]>; changed(): Promise<string[]>; pick(path: string): void }) {
  const [files, setFiles] = useState<string[]>();
  const [first, setFirst] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(0);
  const rows = useRef<HTMLDivElement>(null);
  const sources = useRef({ list, changed });
  const { on } = useAddons();
  const kept = useRef((path: string) => isText(path) || on.some((addon) => addon.opener?.opens(path)));
  useEffect(() => {
    let here = true;
    sources.current.list().then((all) => { if (here) setFiles(all.filter(kept.current)); }, (reason: unknown) => { if (here) setError(message(reason)); });
    // The list is whole without them, so a folder without Git only loses the order.
    sources.current.changed().then((paths) => { if (here) setFirst(paths.filter(kept.current)); }, () => undefined);
    return () => { here = false; };
  }, []);
  const known = new Set(files);
  const recent = first.filter((path) => known.has(path));
  const shown = !files ? [] : typed ? matchFiles(files, typed, ROWS) : [...recent, ...files.filter((path) => !recent.includes(path))].slice(0, ROWS);
  useEffect(() => { rows.current?.querySelector("[aria-selected=true]")?.scrollIntoView?.({ block: "nearest" }); }, [at]);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
      <input autoFocus aria-label="Find a file" placeholder="Find a file" value={typed} autoComplete="off" spellCheck={false}
        className="h-9 shrink-0 rounded-lg border bg-transparent px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 pointer-coarse:h-11 pointer-coarse:text-base"
        onChange={(event) => { setTyped(event.target.value); setAt(0); }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") setAt(Math.min(shown.length - 1, at + 1));
          else if (event.key === "ArrowUp") setAt(Math.max(0, at - 1));
          else if (event.key === "Enter" && !event.nativeEvent.isComposing && shown[at]) pick(shown[at]);
          else return;
          event.preventDefault();
        }} />
      {error && <ErrorText>{error}</ErrorText>}
      <div role="listbox" aria-label="Files" ref={rows} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {shown.map((path, index) => (
          <button key={path} type="button" role="option" aria-selected={index === at} title={path} onClick={() => pick(path)}
            className="flex min-h-8 shrink-0 items-center gap-2 rounded-lg px-2 text-left text-[13px] pointer-coarse:min-h-11 hover:bg-foreground/5 aria-selected:bg-foreground/8">
            <IconFile className="size-4 shrink-0 text-muted-foreground" />
            <span className="max-w-[65%] shrink-0 truncate">{path.slice(path.lastIndexOf("/") + 1)}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{path.slice(0, Math.max(0, path.lastIndexOf("/")))}</span>
            {!typed && recent.includes(path) && <span className="shrink-0 text-muted-foreground">Changed here</span>}
          </button>
        ))}
        {files && !shown.length && <p className="px-2 py-1.5 text-[13px] text-muted-foreground">{typed ? "No file with that name." : "No files to open in this folder."}</p>}
      </div>
    </div>
  );
}
