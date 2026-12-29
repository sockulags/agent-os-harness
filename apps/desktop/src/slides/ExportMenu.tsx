import { useContext, useEffect, useRef, useState } from "react";
import { IconX } from "@tabler/icons-react";

import { MediaContext } from "@/components/media";
import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { FileBuffer, FilesApi } from "@/files/buffer";
import { touch } from "@/lib/touch";
import { baseName, message } from "@/lib/utils";

type Kind = "PowerPoint" | "PDF";
type State = { at: "work"; text: string } | { at: "saved"; path: string; missing: string[]; still?: number } | { at: "printed"; missing: string[] } | { at: "failed"; text: string };

interface Options { buffer: FileBuffer | null; thread: string; folder: string; api: FilesApi }

/** `docs/launch.slides.html` becomes `docs/launch.pptx`. */
const named = (path: string, ending: string) => path.replace(/(\.slides)?\.html?$/i, "") + ending;

/** Writes the deck as a file beside it and says where it went. */
export function useExport({ buffer, thread, folder, api }: Options) {
  const [state, setState] = useState<(State & { of: string }) | null>(null);
  const running = useRef(false);
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  const run = async (kind: Kind) => {
    if (!buffer || running.current) return;
    running.current = true;
    const { path } = buffer;
    const show = (next: State) => { if (here.current) setState({ ...next, of: path }); };
    try {
      const { readDeck } = await import("./deck");
      const deck = readDeck(buffer.state.doc.toString());
      const count = deck.slides.length;
      if (!count) throw new Error("There are no slides in this file yet.");
      const { filesOf } = await import("./export/sources");
      const files = filesOf(api, thread, path);
      const progress = (slide: number) => show({ at: "work", text: `Slide ${slide} of ${count}…` });
      progress(1);
      if (kind === "PowerPoint") {
        const { toPowerPoint } = await import("./export");
        const { bytes, missing, still } = await toPowerPoint(deck, files, progress);
        show({ at: "work", text: "Saving…" });
        show({ at: "saved", path: await api.put(thread, named(path, ".pptx"), new Blob([bytes])), missing, still });
      } else {
        const { printDialog, printed } = await import("./export/pdf");
        let saved: string | null = null;
        const missing = await printed(deck, files, progress, async () => {
          show({ at: "work", text: "Saving…" });
          if (api.pdf) saved = await api.pdf(thread, named(path, ".pdf"));
          else await printDialog(baseName(named(path, "")));
        });
        show(saved === null ? { at: "printed", missing } : { at: "saved", path: saved, missing });
      }
    } catch (reason) {
      show({ at: "failed", text: message(reason) });
    } finally {
      running.current = false;
    }
  };
  const shown = state && state.of === buffer?.path ? state : null;
  return {
    menu: <ExportMenu busy={shown?.at === "work"} run={(kind) => void run(kind)} />,
    result: shown && <Result state={shown} folder={folder} close={() => setState(null)} />,
  };
}

function ExportMenu({ busy, run }: { busy: boolean; run(kind: Kind): void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="xs" variant="ghost" className="shrink-0 text-muted-foreground pointer-coarse:h-10" disabled={busy}>Export</Button>} />
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => run("PowerPoint")}>PowerPoint</DropdownMenuItem>
        <DropdownMenuItem onClick={() => run("PDF")}>PDF</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The whole path, written the way the thread's folder is. */
const whole = (folder: string, path: string) => folder.includes("\\") ? `${folder.replace(/\\$/, "")}\\${path.replaceAll("/", "\\")}` : `${folder.replace(/\/$/, "")}/${path}`;

function Result({ state, folder, close }: { state: State; folder: string; close(): void }) {
  const media = useContext(MediaContext);
  const missing = "missing" in state && state.missing.length > 0 && (
    <span className="block text-muted-foreground">Left out, because {state.missing.length === 1 ? "it was" : "they were"} not found: {state.missing.join(", ")}</span>
  );
  if (state.at === "printed" && !missing) return null;
  return (
    <div className="flex min-h-10 items-center gap-1 px-4 pb-1 text-[13px]">
      {state.at === "failed" ? <ErrorText className="mr-auto min-w-0 text-[13px]">{state.text}</ErrorText> : (
        <p role="status" className="mr-auto min-w-0 wrap-anywhere">
          {state.at === "work" ? <span className="text-muted-foreground">{state.text}</span> : state.at === "saved" && `Saved as ${state.path}`}
          {missing}
          {state.at === "saved" && Boolean(state.still) && <span className="block text-muted-foreground">{state.still === 1 ? "One film is" : `${state.still} films are`} only a picture there, because PowerPoint cannot play WebM.</span>}
        </p>
      )}
      {state.at === "saved" && <>
        <Button size="xs" variant="secondary" className="shrink-0 pointer-coarse:h-10" onClick={() => media.open(whole(folder, state.path))}>Open</Button>
        {!touch() && <Button size="xs" variant="ghost" className="shrink-0" onClick={() => media.reveal(whole(folder, state.path))}>Show in folder</Button>}
      </>}
      {state.at !== "work" && <Button size="xs" variant="ghost" className="size-7 shrink-0 p-0 text-muted-foreground pointer-coarse:size-10" aria-label="Hide" title="Hide" onClick={close}><IconX className="size-4" /></Button>}
    </div>
  );
}
