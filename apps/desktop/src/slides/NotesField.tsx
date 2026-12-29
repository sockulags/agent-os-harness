import { useEffect, useEffectEvent, useState } from "react";

import { Textarea } from "@/components/ui/textarea";
import type { Slide } from "./deck";
import { notesText, tidy, withNotes } from "./notes";

const SAVE_AFTER = 1200;

/** What the user says while a slide is shown, written under it. */
export function NotesField({ slide, edit }: { slide: Slide; edit?(drawn: Slide, source: string): void }) {
  // `base` is the slide the text was written on, and null when the next one there is takes over.
  const [{ text, base }, setState] = useState<{ text: string; base: Slide | null }>({ text: notesText(slide), base: slide });
  if (base !== slide && (!base || tidy(text) === notesText(base) || tidy(text) === notesText(slide))) {
    const now = notesText(slide);
    // A line that was just begun stays under the cursor.
    setState({ text: tidy(text) === now ? text : now, base: slide });
  }
  const changed = base !== null && tidy(text) !== notesText(base);
  const save = () => {
    if (!base || !changed) return;
    setState({ text, base: null });
    edit?.(base, withNotes(base, text));
  };
  const leave = useEffectEvent(save);
  useEffect(() => {
    if (!changed) return;
    const timer = setTimeout(() => leave(), SAVE_AFTER);
    return () => clearTimeout(timer);
  }, [changed, text]);
  // The panel can close, or another slide come, in the middle of a word.
  useEffect(() => () => leave(), []);
  if (!edit && !text) return null;
  return (
    <Textarea aria-label="Notes" value={text} readOnly={!edit} rows={1} placeholder="Notes for when you present"
      className="mt-2 min-h-10 resize-none rounded-lg border-0 bg-transparent px-2 py-2 text-[13px] leading-normal shadow-none hover:bg-foreground/4 focus-visible:bg-foreground/4 focus-visible:ring-0 md:text-[13px] dark:bg-transparent"
      onChange={(event) => setState({ text: event.target.value, base })}
      onBlur={() => { save(); setState((now) => ({ ...now, text: tidy(now.text) })); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") event.currentTarget.blur();
        else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") save();
        else return;
        event.preventDefault();
        event.stopPropagation();
      }} />
  );
}
