import { useState } from "react";
import type { ChangeSpec, Text } from "@codemirror/state";

import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { FileBuffer } from "@/files/buffer";
import type { FilePaneProps } from "@/files/FilePane";
import { message } from "@/lib/utils";
import { StyleView } from "./StyleView";
import { styleBlock } from "./style";

export interface StylesProps extends FilePaneProps {
  buffer: FileBuffer;
  source: Text;
  slides: number;
  at: number;
  go(to: number): void;
  picture(path: string): Promise<string>;
  write(changes: ChangeSpec): void;
}

/** What the user can do with the look of a deck: see it in another style, and save its own for others. */
export function useStyles(props: StylesProps) {
  const { api, thread, buffer, source, slides, write } = props;
  const [choosing, setChoosing] = useState(false);
  const [naming, setNaming] = useState<{ name: string; taken: string[] } | null>(null);
  const [notice, setNotice] = useState<{ text: string; undo(): void } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = (work: () => Promise<void>) => {
    setProblem(null);
    work().catch((reason: unknown) => { setNotice(null); setProblem(message(reason)); });
  };
  const save = (name: string, replace: boolean) => attempt(async () => {
    if (!await buffer.flush()) throw new Error("The file could not be saved, so there is no style of it.");
    const before = await api.addons.slides.saveStyle(thread, buffer.path, name, replace);
    setNaming(null);
    setNotice({
      text: `Saved as the style ${name}. Ask for slides in it by name, or choose it under Change style.`,
      undo: () => attempt(async () => { await api.addons.slides.setStyle(name, before); setNotice(null); }),
    });
  });
  const remove = (name: string) => attempt(async () => {
    const before = await api.addons.slides.setStyle(name, null);
    setNotice({ text: `The style ${name} is removed. Slides that have it stay as they are.`, undo: () => attempt(async () => { await api.addons.slides.setStyle(name, before); setNotice(null); }) });
  });
  const begin = () => attempt(async () => {
    setNotice(null);
    const taken = (await api.addons.slides.styles()).map(({ name }) => name.toLowerCase());
    setNaming({ name: "", taken });
  });

  const items = slides > 0 && <>
    <DropdownMenuSeparator />
    <DropdownMenuItem onClick={() => { setNotice(null); setNaming(null); setChoosing(true); }}>Change style</DropdownMenuItem>
    <DropdownMenuItem onClick={begin}>Save as style</DropdownMenuItem>
  </>;
  const view = choosing && slides > 0 && (
    <StyleView {...props} remove={(name) => { setChoosing(false); remove(name); }} close={() => setChoosing(false)}
      choose={(change, name) => {
        const before = source.sliceString(change.from, change.to);
        write(change);
        setChoosing(false);
        setNotice({
          text: name ? `The style is now ${name}.` : "The style is changed.",
          undo: () => {
            const now = styleBlock(buffer.state.doc.toString());
            if (now?.text === change.insert) write({ from: now.from, to: now.to, insert: before });
            setNotice(null);
          },
        });
      }} />
  );
  const name = naming?.name.split(/\s+/).filter(Boolean).join(" ") ?? "";
  const exists = naming?.taken.includes(name.toLowerCase()) ?? false;
  return {
    items, view,
    notice: <>
      {problem && <ErrorText className="mb-2">{problem}</ErrorText>}
      {naming && <form className="mb-2 flex flex-wrap items-center gap-1 text-[13px]" onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Escape") setNaming(null); }}
        onSubmit={(event) => { event.preventDefault(); if (name) save(name, exists); }}>
        <Input autoFocus aria-label="Name of the style" placeholder="Name of the style" maxLength={60} value={naming.name} onChange={(event) => setNaming({ ...naming, name: event.target.value })} className="h-8 min-w-40 flex-1 text-[13px] pointer-coarse:h-10 md:text-[13px]" />
        <Button type="button" size="sm" variant="ghost" className="pointer-coarse:h-10" onClick={() => { setProblem(null); setNaming(null); }}>Cancel</Button>
        <Button type="submit" size="sm" className="pointer-coarse:h-10" disabled={!name}>{exists ? "Replace" : "Save"}</Button>
        {exists && <p className="w-full text-muted-foreground">There is already a style with this name.</p>}
      </form>}
      {notice && <div role="status" className="mb-1 flex items-center gap-1 text-[13px]">
        <span className="mr-auto min-w-0 py-1 wrap-anywhere">{notice.text}</span>
        <Button size="xs" variant="ghost" className="pointer-coarse:h-10" onClick={notice.undo}>Undo</Button>
        <Button size="xs" variant="ghost" className="pointer-coarse:h-10" onClick={() => setNotice(null)}>OK</Button>
      </div>}
    </>,
  };
}
