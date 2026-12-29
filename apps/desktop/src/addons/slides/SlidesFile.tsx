import { useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import type { AddonFileProps } from "../addon";
import { useExport } from "./ExportMenu";
import SlidesView from "./SlidesView";

/** A slides file in the panel: its buttons in the header, and the slides or their HTML under it. */
export default function SlidesFile({ tools, text, ...props }: AddonFileProps) {
  const { buffer, thread, folder, api } = props;
  const [source, setSource] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const exported = useExport({ buffer, thread, folder, api });
  return <>
    {tools && createPortal(<>
      {!source && <Button size="xs" variant="secondary" className="shrink-0 pointer-coarse:h-10" onClick={() => setPresenting(true)}>Present</Button>}
      {exported.menu}
      <Button size="xs" variant="ghost" className="shrink-0 text-muted-foreground pointer-coarse:h-10" onClick={() => setSource(!source)}>{source ? "Slides" : "HTML"}</Button>
    </>, tools)}
    {exported.result}
    {source ? text : <SlidesView {...props} presenting={presenting} stop={() => setPresenting(false)} />}
  </>;
}
