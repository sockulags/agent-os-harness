import { useContext, useEffect, useRef, useState } from "react";

import { MediaContext } from "@/components/media";
import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { FilesApi } from "@/files/buffer";
import { inTauri } from "@/host";
import { message } from "@/lib/utils";
import { bring, look } from "./import/bring";

interface Props {
  thread: string;
  path: string;
  /** The whole path, when the thread shows the file and another app may open it. */
  shown?: string;
  api: FilesApi;
  /** The slides are there. `missed` is what they do not have. */
  done(path: string, missed: string[]): void;
}

/** Offers to go on with a PowerPoint file as slides. The file itself stays as it is. */
export default function ImportSlides({ thread, path, shown, api, done }: Props) {
  const media = useContext(MediaContext);
  const [found, setFound] = useState<{ path: string; slides: string | null } | null>(null);
  const [state, setState] = useState<{ doing?: string; error?: string }>({});
  useEffect(() => {
    let here = true;
    look(thread, path, api).then((next) => { if (here) setFound(next); }, (reason: unknown) => { if (here) setState({ error: message(reason) }); });
    return () => { here = false; };
  }, [thread, path, api]);
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const make = async () => {
    if (!found) return;
    setState({ doing: "Reading the file" });
    try {
      const made = await bring(thread, found.path, api, (doing) => setState({ doing }));
      // Someone who went on to something else is not taken away from it.
      if (here.current) done(made.path, made.missed);
    } catch (reason) {
      setState({ error: message(reason) });
    }
  };
  const button = "pointer-coarse:h-10";
  const name = found?.slides?.slice(found.slides.lastIndexOf("/") + 1);
  return (
    <div className="flex min-h-0 flex-1 flex-col items-start gap-3 overflow-y-auto px-4 pt-3 pb-6 text-sm">
      {state.error && <ErrorText>{state.error}</ErrorText>}
      {state.doing ? <p role="status" className="text-muted-foreground tabular-nums">Making slides. {state.doing}</p> : found && <>
        <p className="max-w-prose wrap-anywhere">{found.slides ? `Slides were already made from this file, as ${name}.` : "Open this PowerPoint file as slides that you can edit, comment on and present here."}</p>
        <p className="max-w-prose text-muted-foreground">The PowerPoint file stays as it is.</p>
        <div className="flex flex-wrap gap-2">
          {found.slides && <Button size="sm" variant="secondary" className={button} onClick={() => done(found.slides!, [])}>Open the slides</Button>}
          <Button size="sm" variant="secondary" className={button} onClick={() => void make()}>{found.slides ? "Make new slides" : "Open as slides"}</Button>
          {shown && inTauri() && <Button size="sm" variant="ghost" className={`${button} text-muted-foreground`} onClick={() => media.open(shown)}>Open in another app</Button>}
        </div>
      </>}
    </div>
  );
}
