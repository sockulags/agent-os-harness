import { useEffect, useMemo, useRef, useState } from "react";

import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ThreadChoice } from "../contracts/ThreadChoice";
import type { MediaFile } from "../contracts/MediaFile";
import type { ThreadItem } from "../contracts/ThreadItem";
import type { Trust } from "../contracts/Trust";
import type { ThreadView } from "../contracts/ThreadView";
import { IconArrowUp, IconChevronDown, IconChevronRight, IconPlayerStopFilled } from "@tabler/icons-react";

import { Markdown } from "@/components/markdown";
import { AttachButton, DiffRows, DropZone, MediaContext, MediaGroups, PendingFiles, type MediaActions, type Pending } from "@/components/media";
import { ErrorText } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { RAISED } from "@/lib/glass";
import { cn, providerName } from "@/lib/utils";

import { WorkCard, WorkChip } from "./WorkCard";

interface Props {
  view: ThreadView;
  /** Lucas's message with the files attached to it (spec 68). */
  onSend(message: string, attachments: MediaFile[]): void;
  /** Saves a pasted, dropped or picked file so it can go with the next message. */
  onAttach(file: File): Promise<MediaFile>;
  /** URLs and the system's apps for the media the thread shows. */
  media: Omit<MediaActions, "thumbnails">;
  onStop(): void;
  onAnswer(card: string, answer: string): void;
  onStopWorker(worker: string): void;
  onUndoSetting(change: number): void;
  error: string | null;
  /** What the thread's provider offers, from the probe; none when the probe has not seen it. */
  choice: MainAgentChoice | null;
  /** Spec 58: a new model, thought level or trust level, from the next turn on. */
  onChoice(choice: ThreadChoice): void;
  /** The window buttons sit at the header's right end, so the header leaves them room. */
  headerInset?: boolean;
}


/** What kind of work a journey is, in plain words; the journey's own name stays in the hover. */
const WORK_KIND: Record<string, string> = {
  "it-is-slow": "Speed",
  "it-is-broken": "Bug fix",
  "something-new": "New feature",
  "the-work-is-large": "Large work",
  "cleaner-code": "Cleanup",
  "the-work-is-interrupted": "Picking up",
  "the-beta-changes": "Beta change",
};

const PHASE: Record<ThreadView["run"]["phase"], string> = {
  open: "planning",
  begun: "working",
  ended: "done",
};

function status(run: ThreadView["run"]): string {
  const phase = run.paused ? "paused" : PHASE[run.phase];
  const kind = run.journey ? WORK_KIND[run.journey] : undefined;
  return kind ? `${kind} · ${phase}` : phase.charAt(0).toUpperCase() + phase.slice(1);
}

function short(text: string, length = 140): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > length ? `${line.slice(0, length - 1)}…` : line;
}

/** `{"path":"a.md"}` reads as `a.md`: the values, without the JSON around them. */
function argumentsLine(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return short(
        Object.values(parsed as Record<string, unknown>)
          .map((value) => (typeof value === "string" ? value : JSON.stringify(value)))
          .join(" · "),
        80,
      );
    }
  } catch {
    // Not JSON: shown as it is.
  }
  return short(text, 80);
}

/** 18200 reads as 18.2k. */
function compact(count: number): string {
  return count < 1000 ? String(count) : `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k`;
}

const TRUST_LABEL: Record<ThreadView["meta"]["trust"], string> = { ask: "Ask me", standard: "Standard", full: "Full" };

const TRUST_ORDER: Trust[] = ["ask", "standard", "full"];

const chip = "font-normal data-popup-open:bg-muted";

/** The composer's two chips: the agent's model and the trust level. Reasoning is the provider's (spec 63). */
function ChoiceMenus({ meta, choice, onChoice }: { meta: ThreadView["meta"]; choice: MainAgentChoice | null; onChoice(choice: ThreadChoice): void }) {
  const current: ThreadChoice = { model: meta.model, thoughtLevel: meta.thoughtLevel, trust: meta.trust };
  const models = choice?.models ?? [];
  const modelName = models.find((option) => option.id === meta.model)?.name ?? meta.model ?? "default";
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="secondary" size="xs" className={chip} aria-label="Model" />}>
          {providerName(meta.provider)} · {modelName}
          <IconChevronDown data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" className="w-auto min-w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Model, from the next reply</DropdownMenuLabel>
            {models.length === 0 && <DropdownMenuLabel className="font-normal">The probe saw no model choice.</DropdownMenuLabel>}
            <DropdownMenuRadioGroup value={meta.model ?? ""} onValueChange={(value: string) => onChoice({ ...current, model: value })}>
              {models.map((option) => (
                <DropdownMenuRadioItem key={option.id} value={option.id}>
                  {option.name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="xs" className={cn(chip, "text-muted-foreground")} aria-label="Trust" title={TRUST[meta.trust]} />}
        >
          {TRUST_LABEL[meta.trust]}
          <IconChevronDown data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" className="w-auto min-w-72">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Trust, from the next reply</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={meta.trust} onValueChange={(value: Trust) => onChoice({ ...current, trust: value })}>
              {TRUST_ORDER.map((level) => (
                <DropdownMenuRadioItem key={level} value={level} className="items-start">
                  <span className="flex flex-col">
                    <span>{TRUST_LABEL[level]}</span>
                    <span className="text-xs text-muted-foreground">{TRUST[level]}</span>
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

const TRUST: Record<ThreadView["meta"]["trust"], string> = {
  ask: "asks before every change",
  standard: "asks before risky commands",
  full: "asks nothing",
};

/** `"a"` reads as a, and a missing value as unset. */
function settingValue(json: string | null): string {
  if (json === null) return "unset";
  return short(json.startsWith('"') ? (JSON.parse(json) as string) : json, 60);
}

interface ItemProps {
  item: ThreadItem;
  onAnswer: Props["onAnswer"];
  onUndo?: Props["onUndoSetting"];
}

// A fold reads as one quiet line with a chevron that turns when it opens.
const foldSummary =
  "flex w-fit max-w-full cursor-pointer list-none items-center gap-1 rounded-lg px-1.5 py-0.5 text-xs text-muted-foreground transition-colors select-none hover:bg-muted hover:text-foreground [&::-webkit-details-marker]:hidden";
const foldBody = "mt-1 mb-2 ml-3 flex flex-col gap-1.5 border-l pl-3";

function Chevron() {
  return <IconChevronRight className="size-3 shrink-0 transition-transform [[open]>summary>&]:rotate-90" aria-hidden />;
}

const kindClass = "shrink-0 font-mono text-[0.7rem] tracking-wide text-muted-foreground/70 uppercase";

/** A question without options takes a typed answer. */
function FreeAnswer({ onAnswer }: { onAnswer(text: string): void }) {
  const [text, setText] = useState("");
  const send = () => {
    if (text.trim()) onAnswer(text.trim());
  };
  return (
    <form
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <Input aria-label="Your answer" value={text} onChange={(event) => setText(event.target.value)} placeholder="Your answer" />
      <Button type="submit" size="sm" disabled={!text.trim()}>
        Answer
      </Button>
    </form>
  );
}

function Item({ item, onAnswer, onUndo }: ItemProps) {
  switch (item.type) {
    case "user": {
      const bubble = item.text && (
        <div className="max-w-[80%] self-end rounded-3xl rounded-br-md bg-primary px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap text-primary-foreground">{item.text}</div>
      );
      if (item.attachments.length === 0) return bubble;
      // Spec 68: what Lucas attached sits above his bubble, on the same side.
      return (
        <div className="flex max-w-[80%] flex-col items-end gap-1.5 self-end">
          <MediaGroups groups={[{ folder: null, files: item.attachments, total: item.attachments.filter((file) => file.kind !== "file").length }]} compact />
          {bubble}
        </div>
      );
    }
    case "agent":
      return (
        <div className="flex max-w-3xl flex-col gap-3 text-[15px]" data-kind="agent">
          <Markdown text={item.text} />
          <MediaGroups groups={item.media} />
          <DiffRows diffs={item.diffs} />
        </div>
      );
    case "thought":
      return <div className="text-xs text-muted-foreground italic">{item.text}</div>;
    case "tool":
      return (
        <div className="flex items-baseline gap-2 text-xs text-muted-foreground" data-kind="tool">
          <span className={kindClass}>{item.kind || "tool"}</span>
          <span className="min-w-0 flex-1 truncate font-mono">{short(item.title)}</span>
          <span className="shrink-0 text-muted-foreground/70">{item.status}</span>
        </div>
      );
    case "harnessTool":
      return (
        <details className="group text-xs" data-kind="harness">
          <summary className={cn(foldSummary, "px-0 hover:bg-transparent")}>
            <Chevron />
            <span className={kindClass}>harness</span>
            <span className="truncate font-mono">
              {item.tool} {argumentsLine(item.arguments)}
            </span>
          </summary>
          <pre className="mt-1 ml-4 max-h-64 overflow-auto rounded-xl bg-muted/60 p-3 font-mono text-xs whitespace-pre-wrap">{item.result}</pre>
        </details>
      );
    case "activity":
      return (
        <details className="group" data-kind="activity">
          <summary className={foldSummary}>
            <Chevron />
            <span className="truncate">{item.summary}</span>
          </summary>
          <div className={foldBody}>
            {item.steps.map((step, index) => (
              <Item key={index} item={step} onAnswer={onAnswer} onUndo={onUndo} />
            ))}
          </div>
        </details>
      );
    case "turn":
      return (
        <details className="group" data-kind="turn">
          <summary className={foldSummary}>
            <Chevron />
            <span className="truncate">{item.summary}</span>
          </summary>
          <div className={cn(foldBody, "gap-2 [&_[data-kind=agent]]:text-sm [&_[role=note]]:rounded-xl [&_[role=note]]:px-3 [&_[role=note]]:py-1.5 [&_[role=note]]:text-xs")}>
            {item.items.map((inner, index) => (
              <Item key={index} item={inner} onAnswer={onAnswer} onUndo={onUndo} />
            ))}
          </div>
        </details>
      );
    case "gate":
      if (item.decision === "allowed") return null;
      return (
        <div
          className={cn(
            "rounded-2xl border px-4 py-3 text-sm",
            item.decision === "refused"
              ? "border-destructive/30 bg-destructive/5 text-destructive"
              : "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400",
          )}
          role="note"
          aria-label={`Gate ${item.decision}`}
        >
          <strong className="font-medium">{item.decision === "refused" ? "Gate refused" : "Gate asked"}</strong> {item.subject}
          <p className="mt-1 text-xs opacity-80">{item.reason}</p>
        </div>
      );
    case "stage":
      return (
        <div className="self-center text-[0.7rem] tracking-wide text-muted-foreground uppercase">
          Stage begun: {item.journey} · {item.stage}
        </div>
      );
    case "runEnded":
      return <div className="self-center text-[0.7rem] tracking-wide text-muted-foreground uppercase">Run {item.run} ended</div>;
    case "card":
      return (
        <Card size="sm" className="ring-primary/30" role="group" aria-label="Question for you">
          <CardContent className="flex flex-col gap-3">
            <p>{item.question}</p>
            {item.answer === null ? (
              item.options.length ? (
                <div className="flex flex-wrap gap-2">
                  {item.options.map((option, index) => (
                    <Button key={option} variant={index === 0 ? "default" : "outline"} size="sm" onClick={() => onAnswer(item.id, option)}>
                      {option}
                    </Button>
                  ))}
                </div>
              ) : (
                <FreeAnswer onAnswer={(text) => onAnswer(item.id, text)} />
              )
            ) : (
              <p className="text-muted-foreground">You answered: {item.answer}</p>
            )}
          </CardContent>
        </Card>
      );
    case "turnEnded":
      return item.stopReason === "end_turn" ? null : (
        <div className="self-center text-[0.7rem] tracking-wide text-muted-foreground uppercase">Turn {item.stopReason}</div>
      );
    case "error":
      return (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">
          {item.message}
        </div>
      );
    case "setting": {
      const { change, undoneBy } = item;
      return (
        <div className="rounded-2xl bg-muted/60 px-3 py-2 text-xs" role="note" aria-label={`Setting ${change.key} changed`}>
          <div className="flex items-center gap-2">
            <span className={kindClass}>setting</span>
            <span className="min-w-0 flex-1 truncate">
              {change.undoes === null ? (
                <>
                  <code>{change.key}</code> {settingValue(change.before)} → {settingValue(change.after)}
                </>
              ) : (
                <>
                  Undid change {change.undoes}: <code>{change.key}</code> is {settingValue(change.after)} again
                </>
              )}
            </span>
            {change.undoes === null && undoneBy === null && onUndo ? (
              <Button variant="outline" size="xs" onClick={() => onUndo(change.id)}>
                Undo
              </Button>
            ) : null}
            {undoneBy !== null ? <span className="text-muted-foreground">undone</span> : null}
          </div>
          {change.undoes === null ? <p className="mt-1 text-muted-foreground">{change.reason}</p> : null}
        </div>
      );
    }
  }
}

export function ThreadPage({ view, onSend, onAttach, media, onStop, onAnswer, onStopWorker, onUndoSetting, error, choice, onChoice, headerInset = false }: Props) {
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<Pending[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const actions = useMemo<MediaActions>(() => ({ ...media, thumbnails: view.thumbnails }), [media, view.thumbnails]);
  // Spec 68: each file is saved as it is added, so sending only names files already on disk.
  const attach = (files: File[]) => {
    setAttachError(null);
    for (const file of files) {
      onAttach(file).then(
        (saved) => setPending((known) => [...known, { file: saved, preview: URL.createObjectURL(file) }]),
        (failure: unknown) => setAttachError(failure instanceof Error ? failure.message : String(failure)),
      );
    }
  };
  const remove = (path: string) =>
    setPending((known) => {
      const gone = known.find((entry) => entry.file.path === path);
      if (gone) URL.revokeObjectURL(gone.preview);
      return known.filter((entry) => entry.file.path !== path);
    });
  // A stable component, so an open transcript keeps its state while the view updates.
  const WorkerItem = useMemo(() => ({ item }: { item: ThreadItem }) => <Item item={item} onAnswer={onAnswer} />, [onAnswer]);
  const hasWork = view.workers.length > 0 || view.plan.length > 0 || view.subagents.length > 0;
  const itemsRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // Follows the bottom while Lucas is there; scrolling up to read leaves him where he is.
  const atBottom = useRef(true);
  // New entries arrive at the bottom; keep them in sight.
  useEffect(() => {
    const items = itemsRef.current;
    if (items) items.scrollTop = items.scrollHeight;
    atBottom.current = true;
  }, [view.items.length]);
  // Images load after their message is in place and make it taller.
  useEffect(() => {
    const items = itemsRef.current;
    const content = contentRef.current;
    if (!items || !content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current) items.scrollTop = items.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  const send = () => {
    const message = draft.trim();
    if (!message && pending.length === 0) return;
    onSend(message, pending.map((entry) => entry.file));
    setDraft("");
    setPending([]);
  };
  const ready = Boolean(draft.trim()) || pending.length > 0;
  return (
    // The thread measures its own width, so the worker card folds the same beside any sidebar.
    <MediaContext.Provider value={actions}>
    <div className="@container flex h-full min-h-0 flex-col">
      <header className={cn("flex h-12 shrink-0 items-center gap-3 border-b border-black/[0.06] px-8 dark:border-white/[0.06]", headerInset && "pr-40")} data-tauri-drag-region>
        {/* The project lives in the sidebar; its path and the token count are a hover away. */}
        <h2
          data-tauri-drag-region
          className="min-w-0 truncate font-heading text-sm font-semibold"
          title={[
            view.meta.project ?? "no project",
            `${compact(view.inputTokens)} in / ${compact(view.outputTokens)} out`,
            view.run.run ? `${status(view.run)} (run ${view.run.run}, ${view.run.journey ?? "no journey"}, ${view.run.stage ?? "no stage"})` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          {view.meta.title}
        </h2>
        {hasWork && (
          <WorkChip workers={view.workers} plan={view.plan} subagents={view.subagents} Item={WorkerItem} onStop={onStopWorker} className="ml-auto @min-[56rem]:hidden" />
        )}
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* The conversation fades out under the composer instead of ending at a hard line. */}
          <div
            className="fade-bottom min-h-0 flex-1 overflow-y-auto px-8"
            ref={itemsRef}
            onScroll={(event) => {
              const items = event.currentTarget;
              atBottom.current = items.scrollHeight - items.scrollTop - items.clientHeight < 48;
            }}
          >
            <div className="mx-auto flex max-w-3xl flex-col gap-3 pt-6 pb-10" ref={contentRef}>
              {view.items.map((item, index) => (
                <Item key={index} item={item} onAnswer={onAnswer} onUndo={onUndoSetting} />
              ))}
              {view.turnRunning && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
                  <span className="relative flex size-2">
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary/60" />
                    <span className="relative inline-flex size-2 rounded-full bg-primary" />
                  </span>
                  Working…
                </div>
              )}
              {view.queued.map((text, index) => (
                <div key={index} className="flex max-w-[80%] flex-col items-end gap-1 self-end" aria-label="Waiting message">
                  <div className="rounded-3xl rounded-br-md bg-primary/40 px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap text-primary-foreground">{text}</div>
                  <span className="text-[0.7rem] text-muted-foreground">Sends when this turn ends</span>
                </div>
              ))}
            </div>
          </div>
          <footer className="relative px-8 pb-5">
            <div className="mx-auto flex max-w-3xl flex-col gap-2">
              {error && <ErrorText>{error}</ErrorText>}
              {attachError && <ErrorText>{attachError}</ErrorText>}
              <DropZone className={cn("flex flex-col rounded-3xl transition-shadow", RAISED)} onFiles={attach}>
                <PendingFiles pending={pending} onRemove={remove} />
                <Textarea
                  className="max-h-60 min-h-14 rounded-3xl border-0 bg-transparent px-4 pt-3.5 text-[15px] shadow-none md:text-[15px] focus-visible:ring-0 dark:bg-transparent"
                  aria-label="Message"
                  value={draft}
                  placeholder={view.turnRunning ? "Add a message; it goes when this turn ends" : "Message the main agent"}
                  onChange={(event) => setDraft(event.target.value)}
                  onPaste={(event) => {
                    // A pasted screenshot arrives as a file; pasted text stays text.
                    const files = Array.from(event.clipboardData?.files ?? []);
                    if (files.length) {
                      event.preventDefault();
                      attach(files);
                    }
                  }}
                  onKeyDown={(event) => {
                    // Enter sends, also while a turn runs (the message waits for it); Shift+Enter is a new line.
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      send();
                    }
                  }}
                />
                <div className="flex items-center gap-2 px-2.5 pb-2.5">
                  <AttachButton onFiles={attach} />
                  <ChoiceMenus meta={view.meta} choice={choice} onChoice={onChoice} />
                  <span className="ml-auto text-[0.7rem] text-muted-foreground/70">Enter sends · Shift+Enter new line</span>
                  {view.turnRunning && (
                    <Button variant="ghost" size="icon-sm" className="rounded-full text-destructive" aria-label="Stop" onClick={onStop}>
                      <IconPlayerStopFilled />
                    </Button>
                  )}
                  {(!view.turnRunning || ready) && (
                    <Button size="icon-sm" className="rounded-full" aria-label="Send" onClick={send} disabled={!ready}>
                      <IconArrowUp />
                    </Button>
                  )}
                </div>
              </DropZone>
            </div>
          </footer>
        </div>
        {/* The card slides in by growing its column, so the chat moves over instead of jumping. */}
        <aside
          className={cn(
            // The card is pinned to the right edge, so while its column grows it slides in whole instead of being cut off.
            "hidden shrink-0 justify-end overflow-x-hidden overflow-y-auto transition-[width,opacity] duration-300 ease-out motion-reduce:transition-none @min-[56rem]:flex",
            hasWork ? "w-78 opacity-100" : "w-0 opacity-0",
          )}
        >
          {hasWork && (
            <div className="shrink-0 py-6 pr-6">
              <WorkCard workers={view.workers} plan={view.plan} subagents={view.subagents} Item={WorkerItem} onStop={onStopWorker} />
            </div>
          )}
        </aside>
      </div>
    </div>
    </MediaContext.Provider>
  );
}
