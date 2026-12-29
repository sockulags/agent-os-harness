import { type ComponentProps, createContext, type KeyboardEvent, type MouseEvent, type RefObject, useContext, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { SpokenWords, type Dictation } from "@/pages/Dictation";
import { SAVE, skillProblem, slashAt, splitSkills, type SkillCommand } from "@/lib/skills";
import { cn } from "@/lib/utils";

/** The skills a sent message can name, and what each one does. */
export const SkillNames = createContext<ReadonlyMap<string, string>>(new Map());

/** A message as written, with the skills it uses marked. Each mark says what the skill does. */
export function SkillText({ text }: { text: string }) {
  const known = useContext(SkillNames);
  return splitSkills(text, known).map((part, index) => part.skill
    ? <SentSkill key={index} name={part.skill} text={part.text} description={known.get(part.skill) ?? ""} />
    : part.text);
}

function SentSkill({ name, text, description }: { name: string; text: string; description: string }) {
  const [open, setOpen] = useState(false);
  return (
    // A click while the pointer already shows the card keeps it, instead of closing it.
    <Popover open={open} onOpenChange={(next, { reason }) => setOpen(next || reason === "trigger-press")}>
      <PopoverTrigger data-skill={name} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
        className="inline cursor-default rounded-md bg-primary-foreground/15 px-1.5 py-0.5 font-mono text-[0.85em] outline-none hover:bg-primary-foreground/25 focus-visible:ring-2 focus-visible:ring-current">{text}</PopoverTrigger>
      <PopoverContent side="top" align="end" initialFocus={false} finalFocus={false} className="pointer-events-none block w-max max-w-80 rounded-xl px-3 py-2 text-xs leading-relaxed">
        <SkillAbout name={name} description={description} />
      </PopoverContent>
    </Popover>
  );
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
  const names = useMemo(() => new Map(commands.map((command) => [command.name, command.description])), [commands]);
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

/** Keeps the list under the window's top bar, however high up the message field is. */
function fit(list: HTMLDivElement | null) {
  const over = list?.offsetParent?.getBoundingClientRect().top;
  if (list && over) list.style.maxHeight = `${Math.max(96, Math.min(224, over - 60))}px`;
}

/** The list over the composer. Solid, so nothing under it shows through. */
export function SkillList({ picker }: { picker: Picker }) {
  if (!picker.offered.length) return null;
  return (
    <div role="listbox" aria-label="Skills" ref={fit} className="absolute bottom-full left-0 z-20 mb-2 max-h-56 w-[30rem] max-w-full overflow-auto rounded-2xl bg-popover p-1 text-popover-foreground shadow-xl ring-1 ring-foreground/15">
      {picker.offered.map((command, index) => (
        <button key={command.name} type="button" role="option" aria-selected={index === picker.at}
          className="flex w-full items-baseline gap-2 pointer-coarse:flex-col pointer-coarse:gap-0 pointer-coarse:justify-center rounded-xl px-2.5 py-1.5 text-left text-xs pointer-coarse:min-h-11 hover:bg-foreground/5 aria-selected:bg-foreground/10"
          onMouseDown={(event) => event.preventDefault()} onClick={() => picker.choose(command)}>
          <span className="w-36 shrink-0 truncate font-mono pointer-coarse:w-auto">/{command.name}</span>
          <span className="line-clamp-2 min-w-0 flex-1 text-muted-foreground">{command.description}</span>
        </button>
      ))}
    </div>
  );
}

/** Why the first word is not a skill Harness can use. */
export function SkillProblem({ picker }: { picker: Picker }) {
  return picker.problem && <p role="status" className="px-4 pt-2.5 text-xs text-muted-foreground">{picker.problem}</p>;
}

type FieldProps = Omit<ComponentProps<typeof Textarea>, "value"> & { picker: Picker; value: string; field: RefObject<HTMLTextAreaElement | null>; dictation?: Dictation };

/** The message box. Skills are marked in the text itself, and pointing at one says what it does. */
export function SkillField({ picker, field, value, className, title, dictation, onChange, onSelect, onKeyDown, ...props }: FieldProps) {
  const mirror = useRef<HTMLDivElement>(null);
  const about = useId();
  const [shown, setShown] = useState<{ name: string; left: number; bottom: number } | null>(null);
  const marked = picker.used.length > 0;
  const spoken = dictation?.spoken;
  const marks = (text: string) => splitSkills(text, picker.names).map((part, index) => part.skill
    ? <span key={index} data-skill-mark={part.skill} className="rounded-sm bg-primary/20 box-decoration-clone ring-2 ring-primary/20">{part.text}</span>
    : part.text);
  // A textarea cannot style a word, so a copy with the same layout paints the marks behind it.
  const align = () => {
    if (!mirror.current || !field.current) return;
    mirror.current.style.right = `${field.current.offsetWidth - field.current.clientWidth}px`;
    mirror.current.scrollTop = field.current.scrollTop;
  };
  useLayoutEffect(align);
  const point = (event: MouseEvent) => {
    const frame = mirror.current?.getBoundingClientRect();
    for (const mark of frame ? mirror.current!.querySelectorAll<HTMLElement>("[data-skill-mark]") : []) {
      for (const box of mark.getClientRects()) {
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) continue;
        const name = mark.dataset.skillMark!;
        const left = Math.max(8, Math.min(box.left - frame!.left, frame!.width - 328));
        const bottom = frame!.bottom - box.top + 6;
        if (shown?.name !== name || shown.left !== left || shown.bottom !== bottom) setShown({ name, left, bottom });
        return;
      }
    }
    if (shown) setShown(null);
  };
  const hide = () => { if (shown) setShown(null); };
  const card = shown && !picker.offered.length ? picker.used.find((command) => command.name === shown.name) : undefined;
  return (
    <div className="relative flex">
      {(marked || spoken) && (
        <div ref={mirror} aria-hidden="true" className={cn("text-base md:text-sm", className, "pointer-events-none absolute inset-0 max-h-none min-h-0 overflow-hidden pb-2 whitespace-pre-wrap wrap-break-word select-none", spoken ? "text-foreground" : "text-transparent")}>
          {spoken ? <>
            {marks(value.slice(0, spoken.from))}
            <SpokenWords key={spoken.id} text={value.slice(spoken.from, spoken.to)} heard={spoken.heard - spoken.from} />
            {marks(value.slice(spoken.to))}
          </> : marks(value)}
          {"\u200b"}
        </div>
      )}
      <Textarea ref={field} value={value} className={cn(className, "relative", spoken && "text-transparent caret-foreground selection:text-transparent")} {...props}
        placeholder={dictation?.hint ?? props.placeholder}
        title={card ? undefined : title} aria-describedby={marked ? about : undefined}
        onChange={(event) => { dictation?.edited(event.target.value); onChange?.(event); picker.follow(event.target); hide(); }}
        onSelect={(event) => { onSelect?.(event); picker.follow(event.currentTarget); }}
        onKeyDown={(event) => { hide(); if (!picker.onKey(event)) onKeyDown?.(event); }}
        onScroll={() => { align(); hide(); }}
        onMouseMove={marked ? point : undefined} onClick={marked ? point : undefined} onMouseLeave={hide} />
      {marked && <span id={about} className="sr-only">{picker.used.map((command) => `/${command.name}: ${command.description}`).join(" ")}</span>}
      {card && shown && (
        <div role="tooltip" style={{ left: shown.left, bottom: shown.bottom }}
          className="pointer-events-none absolute z-20 w-max max-w-80 animate-in rounded-xl bg-popover px-3 py-2 text-xs leading-relaxed text-popover-foreground shadow-lg ring-1 ring-foreground/10 duration-100 fade-in-0">
          <SkillAbout name={card.name} description={card.description} />
        </div>
      )}
    </div>
  );
}

function SkillAbout({ name, description }: { name: string; description: string }) {
  return <><span className="block font-mono text-primary">/{name}</span><span className="block text-muted-foreground">{description}</span></>;
}
