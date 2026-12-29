import { useContext, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { IconFile, IconRobot } from "@tabler/icons-react";

import { cn, providerName } from "@/lib/utils";
import { FilesContext } from "./context";
import { mentionFile } from "./message";
import { matchFiles } from "./paths";

interface Option { insert: string; name: string; about: string; file: boolean }

const ROWS = 8;

export function mentionAt(text: string, caret: number) {
  const match = /(?:^|[\s(])@([^\s@"]*)$/.exec(text.slice(0, caret));
  return match ? { start: caret - match[1]!.length - 1, query: match[1]! } : null;
}

/** Naming an agent or a file with @, anywhere in the text. */
export function useMentions(text: string, setText: (text: string) => void, field: RefObject<HTMLTextAreaElement | null>) {
  const context = useContext(FilesContext);
  const [caret, setCaret] = useState<number | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const [picked, setPicked] = useState(0);
  const place = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (place.current === null || !field.current) return;
    field.current.focus();
    field.current.setSelectionRange(place.current, place.current);
    place.current = null;
  }, [text, field]);

  const word = context && caret !== null ? mentionAt(text, Math.min(caret, text.length)) : null;
  const options: Option[] = !word ? [] : [
    ...context!.agents.filter((agent) => agent.toLowerCase().startsWith(word.query.toLowerCase()))
      .map((agent) => ({ insert: `@${providerName(agent)}`, name: providerName(agent), about: "Agent", file: false })),
    ...matchFiles(files, word.query, ROWS).map((path) => ({
      insert: mentionFile(path), name: path.slice(path.lastIndexOf("/") + 1), about: path.slice(0, Math.max(0, path.lastIndexOf("/"))), file: true,
    })),
  ].slice(0, ROWS);
  const at = options.length ? picked % options.length : 0;

  const choose = (option: Option) => {
    if (!word || caret === null) return;
    const before = `${text.slice(0, word.start)}${option.insert} `;
    place.current = before.length;
    setText(before + text.slice(caret).replace(/^ /, ""));
    setCaret(null);
    setPicked(0);
  };
  return {
    options, at, choose,
    follow(element: HTMLTextAreaElement) {
      if (!context) return;
      const position = element.selectionStart;
      const next = element.selectionEnd === position && mentionAt(element.value, position) ? position : null;
      if (next === caret) return;
      // Files come and go, so each new @ asks again.
      if (caret === null && next !== null) context.list().then(setFiles, () => setFiles([]));
      setCaret(next);
      setPicked(0);
    },
    close: () => setCaret(null),
    /** True when the key was for the list. */
    onKey(event: KeyboardEvent) {
      if (!options.length || event.shiftKey || event.nativeEvent.isComposing) return false;
      const chosen = options[at];
      if (event.key === "ArrowDown") setPicked(at + 1);
      else if (event.key === "ArrowUp") setPicked(at + options.length - 1);
      else if ((event.key === "Tab" || event.key === "Enter") && chosen) choose(chosen);
      else if (event.key === "Escape") setCaret(null);
      else return false;
      event.preventDefault();
      event.stopPropagation();
      return true;
    },
  };
}

export function MentionList({ picker, className }: { picker: ReturnType<typeof useMentions>; className?: string }) {
  if (!picker.options.length) return null;
  return (
    <div role="listbox" aria-label="Agents and files" className={cn("overflow-auto rounded-2xl bg-popover p-1 text-popover-foreground shadow-xl ring-1 ring-foreground/15", className)}>
      {picker.options.map((option, index) => (
        <button key={option.insert} type="button" role="option" aria-selected={index === picker.at}
          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[13px] pointer-coarse:min-h-11 hover:bg-foreground/5 aria-selected:bg-foreground/10"
          onMouseDown={(event) => event.preventDefault()} onClick={() => picker.choose(option)}>
          {option.file ? <IconFile className="size-4 shrink-0 text-muted-foreground" /> : <IconRobot className="size-4 shrink-0 text-primary" />}
          <span className="max-w-[60%] shrink-0 truncate">{option.name}</span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{option.about}</span>
        </button>
      ))}
    </div>
  );
}
