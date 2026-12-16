import { useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { Textarea } from "@/components/ui/textarea";
import type { MediaFile } from "@/contracts/MediaFile";
import { RecoveredFollowUps, recoverFollowUps } from "./RecoveredFollowUps";
import { remember } from "./launchNotes";
import { deliver } from "./launchDelivery";
import { write } from "./localDraft";
import { appendDraft } from "./ThreadNavigation";
import { Button } from "@/components/ui/button";
import { IconArrowUp } from "@tabler/icons-react";

type Pending = {
  id?: string;
  draft: string;
  messages: { text: string; alternate: boolean }[];
  token: string;
  title: string;
};

function remaining(request: Pending) {
  return [...request.messages.map(item => item.text), request.draft].filter(Boolean).join("\n\n");
}

export interface Launch {
  attach(id: string): void;
  recover(): void;
  focused(): boolean;
}

export interface LaunchHandle {
  begin(text: string, attachments: MediaFile[]): Launch;
  clear(failed?: boolean): void;
}

// Keep the form mounted for retry. Starting should not rerender the sidebar or the form.
export function LaunchSurface({ ref, children, send, failed }: {
  ref: Ref<LaunchHandle>;
  children: ReactNode;
  send(id: string, text: string, alternate: boolean): Promise<void>;
  failed(error: unknown): void;
}) {
  const [submitted, setSubmitted] = useState<{ text: string; attachments: MediaFile[] } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const active = useRef<Pending | null>(null);
  const [attached, setAttached] = useState(false);
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<string[]>([]);

  function edit(value: string) {
    const request = active.current;
    if (!request) return;
    request.draft = value;
    setDraft(value);
    if (!request.id) remember(request.token, request.title, remaining(request));
    else write("harness.thread." + request.id + ".draft", value);
  }

  // Slash commands need the thread's confirmation flow.
  const canSend = !attached && draft.trim() !== "" && !draft.trimStart().startsWith("/");
  function submit(alternate: boolean) {
    if (!canSend) return;
    const request = active.current;
    if (!request || request.id) return;
    const text = draft.trim();
    request.messages.push({ text, alternate });
    setMessages(previous => [...previous, text]);
    edit("");

    input.current?.focus();
  }

  function rememberSelection() {
    const box = input.current;
    const id = active.current?.id;
    if (box && id) write("harness.thread." + id + ".selection", box.selectionStart + "," + box.selectionEnd);
  }

  useImperativeHandle(ref, () => ({
    begin(text, attachments) {
      const request: Pending = { draft: "", messages: [], token: crypto.randomUUID(), title: text || attachments.map(f => f.path).join(", ") };
      active.current = request;
      setDraft("");
      setMessages([]);
      setSubmitted({ text, attachments });
      setAttached(false);
      return {
        attach(id) {
          request.id = id;
          if (request.draft) appendDraft(id, request.draft);
          if (active.current === request) {
            rememberSelection();
            setAttached(true);
          }
          void deliver(id, request.messages, send, error => {
            if (active.current === request) failed(error);
          });
          remember(request.token, "", "");
        },
        recover() {
          recoverFollowUps(request.title, remaining(request));
          remember(request.token, "", "");
        },
        focused: () => document.activeElement === input.current,
      };
    },
    clear(failed) {
      const request = active.current;
      active.current = null;
      if (failed && request) {
        recoverFollowUps(request.title, remaining(request));
        remember(request.token, "", "");
      }
      setSubmitted(null);
    },
  }));

  return <>
    {submitted && (
      <section className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-4 px-5 pb-5">
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl bg-muted px-4 py-3 wrap-anywhere">
            {submitted.text}
            {submitted.attachments.map((file, i) => <div key={i} className="text-xs">{file.path.split(/[\\/]/).pop()}</div>)}
          </div>
          {messages.map((text, i) => <div key={i} className="mt-2 ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl bg-muted px-4 py-3 wrap-anywhere">{text}</div>)}
          <p role="status" className="mt-4 text-sm text-muted-foreground">Starting thread…</p>
        </div>
        <div className="flex items-end gap-2">
          <Textarea ref={input} autoFocus aria-label="Follow-up draft" placeholder="Add a follow-up…"
            value={draft} onSelect={rememberSelection} onChange={event => edit(event.target.value)}
            onKeyDown={event => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || !canSend) return;
              event.preventDefault();
              submit(event.ctrlKey);
            }} />
          <Button size="icon-sm" aria-label="Send follow-up" disabled={!canSend} onClick={() => submit(false)}>
            <IconArrowUp />
          </Button>
        </div>
      </section>
    )}
    <div className={submitted ? "hidden" : "contents"}>
      <RecoveredFollowUps />
      {children}
    </div>
  </>;
}
