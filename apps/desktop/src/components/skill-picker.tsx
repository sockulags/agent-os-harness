import { createContext, type KeyboardEvent, type RefObject, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { IconSlash } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";
import { SAVE, skillProblem, slashAt, splitSkills, type SkillCommand } from "@/lib/skills";

/** The skills a sent message can name, so it can show which one went with it. */
export const SkillNames = createContext<ReadonlySet<string>>(new Set());

/** A message as written, with the skills it uses marked. */
export function SkillText({ text }: { text: string }) {
  const known = useContext(SkillNames);
  return splitSkills(text, known).map((part, index) => part.skill
    ? <span key={index} data-skill={part.skill} title="This skill went with the message" className="rounded-md bg-primary-foreground/15 px-1.5 py-0.5 font-mono text-[0.85em]">{part.text}</span>
    : part.text);
}

/** Picking a skill with `/`, anywhere in the text. */
export function useSkillPicker(commands: SkillCommand[], text: string, setText: (text: string) => void, field: RefObject<HTMLTextAreaElement | null>) {
  // Only where a `/word` is open. Following every move would render the whole thread again for each key.
  const [caret, setCaret] = useState(() => slashAt(text, text.length) ? text.length : null);
  const held = useRef(caret);
  const move = (value: string, position: number) => {
    const next = slashAt(value, position) ? position : null;
    if (next === held.current) return;
    held.current = next;
    setCaret(next);
  };
  const [picked, setPicked] = useState(0);
  const place = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (place.current === null || !field.current) return;
    field.current.focus();
    field.current.setSelectionRange(place.current, place.current);
    place.current = null;
  }, [text, field]);
  const names = useMemo(() => new Set(commands.map((command) => command.name)), [commands]);
  const word = caret === null ? null : slashAt(text, Math.min(caret, text.length));
  const offered = word ? commands.filter((command) =>
    (command.name !== SAVE || word.start === 0)
    && [command.name, command.skill ?? ""].some((name) => name.toLowerCase().startsWith(word.query))) : [];
  const at = offered.length ? picked % offered.length : 0;

  const put = (next: string, position: number) => {
    place.current = position;
    setText(next);
    move(next, position);
    setPicked(0);
  };
  const choose = (command: SkillCommand) => {
    if (!word || caret === null) return;
    const before = `${text.slice(0, word.start)}/${command.name} `;
    put(before + text.slice(caret).replace(/^ /, ""), before.length);
  };
  return {
    names,
    offered,
    at,
    choose,
    used: [...new Set(splitSkills(text, names).flatMap((part) => part.skill ?? []))]
      .flatMap((name) => commands.find((command) => command.name === name) ?? []),
    // While the list is open the word is not finished.
    problem: offered.length ? null : skillProblem(text, commands),
    follow: (element: HTMLTextAreaElement) => move(element.value, element.selectionStart),
    /** Starts a `/` where the caret is. */
    start: () => {
      const from = field.current?.selectionStart ?? text.length;
      const before = text.slice(0, from);
      const lead = !before || /\s$/.test(before) ? "/" : " /";
      const after = text.slice(from);
      put(before + lead + (after && !/^\s/.test(after) ? " " : "") + after, from + lead.length);
    },
    /** True when the key was for the list. */
    onKey: (event: KeyboardEvent) => {
      if (!offered.length || event.shiftKey || event.nativeEvent.isComposing) return false;
      const chosen = offered[at];
      if (event.key === "ArrowDown") setPicked(at + 1);
      else if (event.key === "ArrowUp") setPicked(at + offered.length - 1);
      else if ((event.key === "Tab" || event.key === "Enter") && chosen) choose(chosen);
      else return false;
      event.preventDefault();
      return true;
    },
  };
}

type Picker = ReturnType<typeof useSkillPicker>;

/** The list over the composer. Solid, so nothing under it shows through. */
export function SkillList({ picker }: { picker: Picker }) {
  if (!picker.offered.length) return null;
  return (
    <div role="listbox" aria-label="Skills" className="absolute bottom-full left-0 z-20 mb-2 max-h-56 w-96 max-w-full overflow-auto rounded-2xl bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10">
      {picker.offered.map((command, index) => (
        <button key={command.name} type="button" role="option" aria-selected={index === picker.at}
          className="flex w-full items-baseline gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs hover:bg-foreground/5 aria-selected:bg-foreground/10"
          onMouseDown={(event) => event.preventDefault()} onClick={() => picker.choose(command)}>
          <span className="shrink-0 font-mono">/{command.name}</span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{command.description}</span>
        </button>
      ))}
    </div>
  );
}

/** Which skills go with the draft, or why the first word is not one. */
export function SkillMarks({ picker }: { picker: Picker }) {
  if (picker.problem) return <p role="status" className="px-4 pt-2.5 text-xs text-muted-foreground">{picker.problem}</p>;
  if (!picker.used.length) return null;
  return (
    <ul aria-label="Skills in this message" className="flex flex-col gap-1 px-3.5 pt-3 text-xs">
      {picker.used.map((command) => (
        <li key={command.name} className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 rounded-md bg-primary/12 px-1.5 py-0.5 font-mono text-primary">/{command.name}</span>
          <span className="truncate text-muted-foreground">{command.description}</span>
        </li>
      ))}
    </ul>
  );
}

export function SkillButton({ picker }: { picker: Picker }) {
  return (
    <Button type="button" variant="ghost" size="icon-sm" className="rounded-full text-muted-foreground" aria-label="Use a skill" title="Use a skill (/)"
      onMouseDown={(event) => event.preventDefault()} onClick={picker.start}>
      <IconSlash />
    </Button>
  );
}
