import { useState } from "react";
import type { ChangeSpec, Text } from "@codemirror/state";

import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import type { FileBuffer } from "@/files/buffer";
import type { FilePaneProps } from "@/files/FilePane";
import { message } from "@/lib/utils";
import { StyleView } from "./StyleView";
import { asStyle, styleBlock } from "./style";

export interface StylesProps extends FilePaneProps {
  buffer: FileBuffer;
  source: Text;
  slides: number;
  at: number;
  go(to: number): void;
  picture(path: string): Promise<string>;
  write(changes: ChangeSpec): void;
}

export const STYLE_FILE = "slides-style.slides.html";

/** What the user can do with the look of a deck: see it in another style, and make its own the style for new ones. */
export function useStyles(props: StylesProps) {
  const { api, thread, buffer, source, slides, picture, write } = props;
  const [choosing, setChoosing] = useState(false);
  const [notice, setNotice] = useState<{ text: string; undo(): void } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = (work: () => Promise<void>) => {
    setProblem(null);
    work().catch((reason: unknown) => { setNotice(null); setProblem(message(reason)); });
  };
  const set = (everywhere: boolean, text: string | null) => attempt(async () => {
    const before = await api.setStyle(thread, everywhere, text);
    const where = everywhere ? "all projects" : "this project";
    setNotice({
      text: text === null ? `The style for ${where} is gone. New slides no longer follow it.` : `New slides in ${where} now follow this style.`,
      undo: () => attempt(async () => { await api.setStyle(thread, everywhere, before); setNotice(null); }),
    });
  });
  const use = (everywhere: boolean) => attempt(async () => set(everywhere, await asStyle(source.toString(), buffer.path, everywhere, picture)));
  const shared = buffer.path.endsWith(`/${STYLE_FILE}`) || buffer.path.endsWith(`\\${STYLE_FILE}`);

  const items = slides > 0 && <>
    <DropdownMenuSeparator />
    <DropdownMenuItem onClick={() => { setNotice(null); setChoosing(true); }}>Change style</DropdownMenuItem>
    <DropdownMenuGroup>
      <DropdownMenuLabel className="text-[13px]">Use as my style</DropdownMenuLabel>
      <DropdownMenuItem disabled={buffer.path === STYLE_FILE} onClick={() => use(false)}>In this project</DropdownMenuItem>
      <DropdownMenuItem disabled={shared} onClick={() => use(true)}>In all projects</DropdownMenuItem>
    </DropdownMenuGroup>
  </>;
  const view = choosing && slides > 0 && (
    <StyleView {...props} remove={(everywhere) => { setChoosing(false); set(everywhere, null); }} close={() => setChoosing(false)}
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
  return {
    items, view,
    notice: <>
      {problem && <ErrorText className="mb-2">{problem}</ErrorText>}
      {notice && <div role="status" className="mb-1 flex items-center gap-1 text-[13px]">
        <span className="mr-auto min-w-0 py-1 wrap-anywhere">{notice.text}</span>
        <Button size="xs" variant="ghost" className="pointer-coarse:h-10" onClick={notice.undo}>Undo</Button>
        <Button size="xs" variant="ghost" className="pointer-coarse:h-10" onClick={() => setNotice(null)}>OK</Button>
      </div>}
    </>,
  };
}
