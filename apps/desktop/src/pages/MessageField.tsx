import { useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { SkillField } from "@/components/skill-picker";
import { MentionList, useMentions } from "@/files/mention";
import { touch } from "@/lib/touch";
import type { ThreadItem } from "../contracts/ThreadItem";
import { nextMessage } from "./nextMessage";

type Props = ComponentProps<typeof SkillField> & {
  conversation?: ThreadItem[];
  thread: string;
  setDraft: (text: string) => void;
  attach: (files: File[]) => void;
  pasteLimit: number;
};

export function MessageField({ conversation, thread, setDraft, attach, pasteLimit, ...props }: Props) {
  const { value, field, placeholder, onKeyDown } = props;
  const suggestion = useMemo(() => conversation && nextMessage(conversation), [conversation]);
  const [dismissed, dismiss] = useState<string>();
  const id = JSON.stringify([thread, suggestion?.at]);
  const visible = !value && dismissed !== id ? suggestion : undefined;
  const composing = useRef(false);
  const names = useMentions(value, setDraft, field);
  const mobile = touch();
  const key = mobile ? (visible?.lang === "sv" ? "Blanksteg" : "Space") : "Tab";

  // Software keyboards can insert a space without sending keydown.
  useLayoutEffect(() => {
    const input = field.current;
    if (!input || !visible || !mobile) return;
    const insert = (event: InputEvent) => {
      if (event.inputType !== "insertText" || event.data !== " " || input.value ||
          composing.current || event.isComposing || event.defaultPrevented || !event.cancelable) return;
      event.preventDefault();
      dismiss(id);
      setDraft(visible.text);
    };
    input.addEventListener("beforeinput", insert);
    return () => input.removeEventListener("beforeinput", insert);
  }, [field, id, mobile, setDraft, visible]);

  return <>
    <MentionList picker={names} className="absolute bottom-full left-0 z-20 mb-2 max-h-72 w-[30rem] max-w-full" />
    <SkillField {...props}
    onChange={event => { props.onChange?.(event); names.follow(event.target); }}
    onSelect={event => { props.onSelect?.(event); names.follow(event.currentTarget); }}
    onBlur={event => { props.onBlur?.(event); names.close(); }}
    placeholder={visible ? visible.text + "  ·  " + key : placeholder}
    onCompositionStart={() => { composing.current = true; }}
    onCompositionEnd={() => { composing.current = false; }}
    onKeyDown={event => {
      if (names.onKey(event)) return;
      if (visible && !event.currentTarget.value && !composing.current && !event.nativeEvent.isComposing &&
          !event.defaultPrevented && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
        if (event.key === "Escape") dismiss(id);
        if (!mobile && event.key === "Tab" && !event.repeat) {
          event.preventDefault();
          dismiss(id);
          setDraft(visible.text);
          return;
        }
      }
      onKeyDown?.(event);
    }}
    onPaste={event => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length) {
        event.preventDefault();
        attach(files);
        return;
      }
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (pasteLimit > 0 && text.split("\n").length >= pasteLimit) {
        event.preventDefault();
        attach([new File([text], "pasted.txt", { type: "text/plain" })]);
      }
    }}
    />
  </>;
}
