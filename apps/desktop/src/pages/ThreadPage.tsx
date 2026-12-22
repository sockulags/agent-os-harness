import { usePause } from "./usePause";
import { useLaunchDelivery } from "./launchDelivery";
import { ThreadPreview } from "./ThreadPreview";
import { useThreadFiles } from "./useThreadFiles";
import { useReadingPosition } from "./useReadingPosition";
import { useHistoryWindow } from "./useHistoryWindow";
import { RunningTurn } from "./LiveWords";
import { WaitingMessages, type WaitingMessage } from "./WaitingMessages";
import { BackgroundWork } from "./Working";
import { GitView } from "./GitView";
import { short, compact, sendHint } from "./threadLabels";
import { backgroundCount, status } from "./runStatus";
import { memo, useCallback, useMemo, useState } from "react";
import { appendDraft, Bookmarks, ThreadNavigation, useDraft, useHistoryActions, useThreadNavigation } from "./ThreadNavigation";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ThreadChoice } from "../contracts/ThreadChoice";
import type { MediaFile } from "../contracts/MediaFile";
import type { PlaybookCommand } from "../contracts/PlaybookCommand";
import type { ThreadItem } from "../contracts/ThreadItem";
import type { ThreadView } from "../contracts/ThreadView";
import { MapControl } from "./ProjectMap";
import { ProjectButton, ProjectRouting, type ProjectApi } from "./ProjectButton";
import { IconLayoutSidebarRight, IconArrowDown, IconArrowUp, IconPencil, IconPlayerPlay, IconPlayerStopFilled, IconRepeat } from "@tabler/icons-react";
import { VisualPinContext } from "@/components/visual-pin";
import { AnnotationContext } from "@/components/annotate";
import { AttachButton, DropZone, MediaContext, PendingFiles, type MediaActions } from "@/components/media";
import { ErrorText } from "@/components/page";
import { ThreadHold } from "@/components/thread-hold";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ContextMeter as Meter } from "./ContextMeter";
import { RAISED } from "@/lib/glass";
import { cn } from "@/lib/utils";
import { WorkCard, WorkChip } from "./WorkCard";
import { ReviewDialog, useThreadReview, type LoadArtifact, type LoadReview } from "./ThreadReview";
import { ChoiceMenus } from "./ChoiceMenus";
import { HistoryItem, Item, ThreadReplies } from "./ThreadItems";

interface Props {
  focusComposer?: boolean;
  projectApi?: ProjectApi & Partial<Pick<import("../api").Api, "onThreadLive">>;
  view: ThreadView;
  onReview?: LoadReview;
  onArtifact?: LoadArtifact;
  /** Lucas's message with the files attached to it (spec 68). */
  /** Spec 73: `other` while a turn runs: wait if Send goes into the turn, or the other way round. */
  onSend(message: string, attachments: MediaFile[], other?: boolean): void | Promise<boolean>;
  /** Saves a pasted, dropped or picked file so it can go with the next message. */
  onAttach(file: File): Promise<MediaFile>;
  /** URLs and the system's apps for the media the thread shows. */
  media: Omit<MediaActions, "thumbnails" | "tableRows">;
  /** Stops the turn; the messages that waited for it come back for the composer. */
  onStop(): Promise<WaitingMessage[]>;
  onPause?(id: string): Promise<void>;
  onResume?(id: string, guidance: string, releaseReserve?: number, excluded?: import("@/contracts/TaskLink").TaskLink[]): Promise<void>;
  onUndoBuilder?(id: string, worker: string): Promise<void>;
  /** Spec 69: stops the turn so the waiting messages go now. */
  onSteer(): void;
  /** Spec 69: takes a waiting message back; its text, or null when it already went. */
  onUnqueue(index: number): Promise<WaitingMessage | null>;
  onAnswer(card: string, answer: string): void;
  /** Spec 69: closes a question without answering it. */
  onDismiss(card: string): void;
  onStopWorker(worker: string): void;
  /** Spec 71: Lucas's words for one worker. */
  onMessageWorker?(worker: string, text: string): void;
  /** Spec 71: a worker's task again, on `model` or the role's. */
  onRestartWorker?(worker: string, model: string | null): void;
  /** Spec 71: the main agent goes on in a fresh session. */
  onCompact?(): void;
  onUndoSetting(change: number): void;
  error: string | null;
  /** What the thread's provider offers, from the probe; none when the probe has not seen it. */
  choice: MainAgentChoice | null;
  /** Spec 58: a new model, thought level or trust level, from the next turn on. */
  onChoice(choice: ThreadChoice): void;
  /** Spec 70: the providers that can be the main agent, to switch to mid-thread. */
  agents?: MainAgentChoice[];
  onSwitchAgent?(provider: string, model?: string | null): void;
  playbooks?: PlaybookCommand[];
  /** Spec 70: a new thread with the same project and first message. */
  onRerun?(): void;
  /** The window buttons sit at the header's right end, so the header leaves them room. */
  headerInset?: boolean;
}
const ContextMeter = memo(Meter);
/** Spec 71: minutes since a time, for "nothing new for 12 min". */
function minutesSince(at: string | null): number | null {
  const then = at ? new Date(at).getTime() : NaN;
  return Number.isNaN(then) ? null : Math.max(0, Math.floor((Date.now() - then) / 60_000));
}

export const CONTINUE_MESSAGE = "Continue where you stopped: Harness closed before your last turn finished. Check the task list and your workers with gate_status and wait_workers, then go on.";
export const NUDGE_MESSAGE = "Nothing has happened in this thread for a while. If you are stuck, say what blocks you; otherwise go on, and check your workers with wait_workers.";

export function ThreadPage({
  focusComposer,
  projectApi,
  view,
  onReview,
  onArtifact,
  onSend: submitMessage,
  onAttach,
  media,
  onStop,
  onPause,
  onResume,
  onUndoBuilder,
  onSteer,
  onUnqueue,
  onAnswer,
  onDismiss,
  onStopWorker,
  onMessageWorker,
  onRestartWorker,
  onCompact,
  onUndoSetting,
  error,
  choice,
  onChoice,
  agents,
  onSwitchAgent,
  playbooks = [],
  onRerun,
  headerInset = false,
}: Props) {
  const threadId = view.meta.id;
  const recovery = useLaunchDelivery(threadId, submitMessage);
  const onSend = useMemo<Props["onSend"]>(() => recovery ? () => Promise.resolve(false) : submitMessage, [recovery, submitMessage]);
  const [pinned, pin] = useState<string | null>(null);
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const visual = useMemo(() => ({ pinned, pin, panel }), [pinned, panel]);
  const [previewOpen, showPreview] = useState(false);
  const held = Boolean(view.run.userPaused);
  const activeWork = view.turnRunning || backgroundCount(view) > 0;
  const { pause, pausing, pauseError } = usePause(threadId, onPause);
  const [draft, setDraft, restoreDraft] = useDraft(threadId);
  const navigation = useThreadNavigation(threadId);
  // Spec 70: the earlier message being changed, and the highlighted `/` command.
  const [editing, setEditing] = useState<string | null>(null);
  const [pick, setPick] = useState(0);
  const slash = /^\/[\w:-]*$/.test(draft) ? draft.slice(1).toLowerCase() : null;
  const commands = slash === null ? [] : playbooks.filter((command) => command.name.toLowerCase().startsWith(slash));
  const complete = (command: PlaybookCommand) => {
    setDraft(`/${command.name} `);
    setPick(0);
  };
  const { pending, saving, save, remove, restore, attachFiles: attach, attachError, acknowledge } = useThreadFiles(threadId, media.src, onAttach);
  const actions = useMemo<MediaActions>(() => ({ ...media, thumbnails: view.thumbnails, tableRows: view.tableRows }), [media, view.thumbnails, view.tableRows]);
  // A stable component, so an open transcript keeps its state while the view updates.
  const WorkerItem = useMemo(() => ({ item }: { item: ThreadItem }) => <Item item={item} onAnswer={onAnswer} />, [onAnswer]);
  const block = view.run.blocked;
  const reviewing = block?.reviewState === "queued" || block?.reviewState === "running";
  const reviewed = !block?.refreshReview && block?.reviewState === "done";
  const blockTitle = block?.reviewState === "queued" ? "Independent review queued"
    : block?.reviewState === "running" ? "Independent review in progress"
    : reviewed ? "Review returned"
    : block?.needsReview ? "Waiting for review"
    : "Verification blocked";
  const { itemsRef, contentRef, composerRef, details, setDetails, showJump, toBottom, readHistory, rememberPosition, rememberSelection } =
    useReadingPosition(threadId, view.items.length + view.queued.length, draft);
  const review = useThreadReview(view, onReview, onArtifact, details);
  const hasWork = view.workers.length > 0 || view.plan.length > 0 || view.subagents.length > 0
    || Boolean(view.run.acceptance || view.run.qualityIssue || (review && (view.run.run || view.meta.project)));
  const send = (other = false) => {
    const typed = draft.trim();
    if (recovery || held || pausing || saving || attachError) return;
    if (!typed && pending.length === 0) return;
    // Spec 70: a changed earlier message says which one it replaces, so the agent redoes from there.
    const message = editing !== null && typed ? `Instead of my earlier message ("${short(editing, 80)}"), I mean:\n\n${typed}` : typed;
    const files = pending.map((entry) => entry.file);
    const sent = other && view.turnRunning ? onSend(message, files, true) : onSend(message, files);
    void sent?.then((accepted) => {
      if (accepted) return;
      restoreDraft(message);
      restore(files);
    });
    setDraft("");
    remove();
    setEditing(null);
    toBottom();
  };
  const edit = useCallback((text: string) => {
    setEditing(text);
    setDraft(text);
    composerRef.current?.focus();
  }, [composerRef, setDraft]);
  const { first, earlier, sentinel } = useHistoryWindow(view, navigation.open, itemsRef);
  const history = useMemo(() => view.items.slice(first).map((item, index) => (
    <HistoryItem key={item.type === "card" ? `card:${item.id}` : first + index} item={item} onAnswer={onAnswer} onDismiss={onDismiss} onUndo={onUndoSetting} onEdit={edit} />
  )), [first, view.items, onAnswer, onDismiss, onUndoSetting, edit]);
  const takeBack = (messages: WaitingMessage[]) => {
    restoreDraft(messages.map(item => item.text).filter(Boolean).join("\n\n"));
    restore(messages.flatMap(item => item.attachments));
  };
  const { lastSent, hasTurn } = useHistoryActions(view.items);
  const failed = !view.turnRunning && view.items.at(-1)?.type === "error" && lastSent?.text;
  const projectControls = useMemo(() => <>
    {view.meta.project && projectApi?.gitProject && (
      <GitView key={threadId} api={projectApi} view={view} src={media.src}
        prepare={text => appendDraft(threadId, text)}
        send={async text => (await onSend(text, [])) !== false} />
    )}
    {projectApi?.projectContext && <ProjectButton api={projectApi} meta={view.meta} />}
  </>, [view, threadId, projectApi, media.src, onSend]);
  const ready = !recovery && !saving && !attachError && (Boolean(draft.trim()) || pending.length > 0);
  return (
    <ThreadReplies>
    <ProjectRouting id={threadId} api={projectApi} project={view.meta.project}>
    <MediaContext.Provider value={actions}>
      <AnnotationContext.Provider value={save}>
    <div className="@container flex h-full min-h-0 flex-col">
      <header className={cn("relative flex min-h-12 shrink-0 items-center gap-2 border-b border-foreground/8 pl-12 pr-2 @max-[34rem]:flex-wrap @max-[34rem]:gap-y-1 @max-[34rem]:pt-2 @max-[34rem]:pb-2", headerInset && "pr-36")} data-tauri-drag-region>
        <h2
          data-tauri-drag-region
          className="min-w-0 truncate font-heading text-sm font-semibold @max-[34rem]:order-last @max-[34rem]:-ml-8 @max-[34rem]:shrink-0 @max-[34rem]:basis-[calc(100cqw-2rem)]"
          title={[
            view.meta.project ?? "no project",
            `${compact(view.inputTokens)} in / ${compact(view.outputTokens)} out`,
            view.run.run ? `${status(view.run)} (run ${view.run.run}, ${view.run.journey ?? "no journey"}, ${view.run.stage ?? "no stage"})` : null,
            view.meta.title,
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          {view.meta.title}
        </h2>
        {view.isolatedWorktree && (
          <span className="shrink-0 rounded border border-current/20 px-1.5 py-0.5 text-xs text-muted-foreground @max-[34rem]:order-last @max-[34rem]:-ml-8"
            title={`Changes stay in this checkout until you integrate them.\n${view.meta.project}`}>
            Separate worktree
          </span>
        )}
        {projectControls}
        <Button size="sm" variant="ghost" aria-expanded={previewOpen} onClick={() => { if (!previewOpen) { pin(null); setDetails(false); } showPreview(!previewOpen); }}>Preview</Button>
        {navigation.button}
        {hasWork && !view.turnRunning && (
          <Button size="icon-sm" variant="ghost" className="ml-auto hidden @min-[56rem]:inline-flex"
            aria-label="Work details" title="Work details" aria-expanded={details && !pinned}
            onClick={() => { setDetails(!details || Boolean(pinned)); pin(null); }}>
            <IconLayoutSidebarRight />
          </Button>
        )}
        {hasWork && (
          <WorkChip view={view} review={review} onOpen={pinned ? () => pin(null) : undefined} Item={WorkerItem} onStop={onStopWorker} onMessage={onMessageWorker} onRestart={onRestartWorker} models={agents} className="ml-auto @min-[56rem]:hidden" />
        )}
      </header>
      <div className="relative flex min-h-0 flex-1 flex-col @min-[56rem]:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <ThreadNavigation navigation={navigation} thread={threadId} items={view.items} content={contentRef} onNavigate={readHistory} />
          <MapControl />
          <div
            className={cn("min-h-0 flex-1 overflow-y-auto px-4 sm:px-8", !pinned && "fade-bottom")}
            ref={itemsRef}
            onScroll={event => rememberPosition(event.currentTarget)}
          >
            <div className="mx-auto flex max-w-3xl flex-col gap-3 pt-6 pb-10 [&_[data-thread-match]]:rounded-lg [&_[data-thread-match]]:outline-2 [&_[data-thread-match]]:outline-offset-4 [&_[data-thread-match]]:outline-primary/50" ref={contentRef}>
              {first > 0 && <button type="button" ref={sentinel} onClick={earlier}
                className="self-center text-xs text-muted-foreground hover:text-foreground">Show earlier messages</button>}
              <Bookmarks.Provider value={navigation.bookmarks}>
                <VisualPinContext.Provider value={visual}>
                  {history}
                </VisualPinContext.Provider>
              </Bookmarks.Provider>
              {failed && !held && !view.uncertain && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => onSend(lastSent.text, [])}>
                    Try again
                  </Button>
                  {lastSent.attachments.length > 0 && <span className="text-xs text-muted-foreground">Only the text will be sent again.</span>}
                </div>
              )}
              {view.interrupted && !view.uncertain && !block && !view.turnRunning && !held && (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-teal-600/25 bg-teal-500/5 px-4 py-3 text-sm" role="status" aria-label="Interrupted">
                  <span className="flex-auto basis-48">Harness closed before this turn finished.</span>
                  <Button size="sm" onClick={() => onSend(CONTINUE_MESSAGE, [])}>
                    <IconPlayerPlay data-icon="inline-start" />
                    Continue
                  </Button>
                </div>
              )}
              {block && !view.turnRunning && (
                <section role="status" aria-label="Run blocked" className={cn(
                  "rounded-xl border px-4 py-3 text-sm",
                  reviewing ? "border-teal-600/25 bg-teal-500/5" : "border-amber-500/30 bg-amber-500/5",
                )}>
                  <h3 className="font-semibold">{blockTitle}</h3>
                  <p className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap wrap-anywhere">
                    {block.reason}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-3 empty:hidden">
                    {block.pullRequest && (
                      <a className="text-teal-800 underline underline-offset-4 dark:text-teal-300" href={block.pullRequest} target="_blank" rel="noreferrer">View PR</a>
                    )}
                  </div>
                </section>
              )}
              {!block && !view.turnRunning && onRerun && hasTurn && (
                <Button variant="ghost" size="xs" className="-mt-1 w-fit text-muted-foreground" onClick={onRerun} title="A new thread with the same project and first message">
                  <IconRepeat data-icon="inline-start" />
                  Run again in a new thread
                </Button>
              )}
              {!held && !view.turnRunning && <BackgroundWork view={view} />}
              {view.turnRunning && <RunningTurn view={view} subscribe={projectApi?.onThreadLive}>
                {hasWork && <Button variant="ghost" size="xs" className="hidden @min-[56rem]:inline-flex text-muted-foreground"
                  aria-expanded={details && !pinned} onClick={() => { setDetails(!details || Boolean(pinned)); pin(null); }}>
                  {details && !pinned ? "Hide details" : "Details"}
                </Button>}
              </RunningTurn>}
              {view.repeatedFailure && !held && (
                <div role="status" aria-label="Repeated failures" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm">
                  <span className="min-w-0 flex-auto basis-48 wrap-anywhere">
                    {view.repeatedFailure.worker && <strong className="block text-xs font-medium text-amber-900 dark:text-amber-300">Worker {view.repeatedFailure.worker}</strong>}
                    {view.repeatedFailure.title} failed {view.repeatedFailure.count} times in a row.
                  </span>
                  <Button size="sm" variant="outline" onClick={() => {
                    const worker = view.repeatedFailure?.worker;
                    if (worker) onStopWorker(worker);
                    else if (view.turnRunning) void onStop().then(takeBack);
                  }}>
                    {view.repeatedFailure.worker ? "Stop worker" : "Stop turn"}
                  </Button>
                </div>
              )}
              {view.stalled && !held && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm" role="status" aria-label="Seems stuck">
                  <span className="flex-auto basis-44">
                    <strong className="font-medium">{`Nothing new for ${minutesSince(view.lastActivityAt) ?? "a few"} min`}</strong>
                    <span className="block text-xs text-muted-foreground">The agent may be stuck. Nudge it for an update.</span>
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void onSend(NUDGE_MESSAGE, []);
                      // A message sent during a turn waits; the nudge should go now.
                      if (view.turnRunning) onSteer();
                    }}
                  >
                    Nudge
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-700 dark:text-red-300"
                    title="Stop this thread’s active turn and all running or queued workers"
                    onClick={() => {
                      for (const worker of view.workers) if (worker.state === "running" || worker.state === "queued") onStopWorker(worker.id);
                      if (view.turnRunning) void onStop().then(takeBack);
                    }}
                  >
                    Stop
                  </Button>
                </div>
              )}
              <WaitingMessages view={view} held={held} pausing={pausing} onSteer={onSteer}
                onUnqueue={onUnqueue} takeBack={texts => restoreDraft(texts.join("\n\n"))} dismiss={projectApi?.dismissDelivery}
                restore={restore} />
            </div>
          </div>
          <footer className="relative px-4 pb-5 sm:px-8">
            {showJump && (
              <Button
                variant="secondary"
                size="xs"
                className={cn("mx-auto mb-2 flex w-fit rounded-full shadow-sm", RAISED)}
                onClick={toBottom}
              >
                <IconArrowDown data-icon="inline-start" />
                Latest
              </Button>
            )}
            <div className="mx-auto flex max-w-3xl flex-col gap-2">
              {recovery}
              {error && <ErrorText className="max-h-32 overflow-auto whitespace-pre-wrap wrap-anywhere">{error}</ErrorText>}
              {pausing && !held && <p role="status" className="px-3 text-sm">Pausing. Wait for the agent, workers and checks to stop before editing.</p>}
              {pauseError && <ErrorText className="max-h-32 overflow-auto whitespace-pre-wrap wrap-anywhere">{pauseError}</ErrorText>}
              {held && onResume && (
                <ThreadHold
                  key={JSON.stringify([threadId, view.run.quotaReserve, view.graph, view.plan])} view={view}
                  reserve={view.run.quotaReserve}
                  id={threadId}
                  stopping={activeWork || pausing}
                  undoBuilder={view.undoBuilder}
                  files={view.workers.find((worker) => worker.id === view.undoBuilder)?.files}
                  onResume={onResume}
                  onUndoBuilder={onUndoBuilder}
                />
              )}
              {editing !== null && (
                <div className="flex items-center gap-2 px-3 text-xs text-muted-foreground">
                  <IconPencil className="size-3.5" />
                  <span className="min-w-0 flex-1 truncate">Changing an earlier message; the agent redoes from it</span>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="h-5 px-1.5"
                    onClick={() => {
                      setEditing(null);
                      setDraft("");
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              )}
              {attachError && <div role="alert">
                <ErrorText className="max-h-32 overflow-auto whitespace-pre-wrap wrap-anywhere">{attachError}</ErrorText>
                <Button size="sm" variant="outline" onClick={acknowledge}>Continue without failed files</Button>
              </div>}
              {!held && <DropZone className={cn("@container/composer relative flex flex-col rounded-2xl transition-shadow focus-within:ring-2 focus-within:ring-teal-600/50", RAISED)} onFiles={attach}>
                {commands.length > 0 && (
                  // Available skills for this conversation.
                  <div className={cn("absolute bottom-full left-0 z-20 mb-2 max-h-56 w-80 max-w-full overflow-auto rounded-2xl p-1 text-sm", RAISED, "bg-popover")} role="listbox" aria-label="Skills">
                    {commands.map((command, index) => (
                      <button
                        key={command.name}
                        type="button"
                        role="option"
                        aria-selected={index === pick % commands.length}
                        className="flex w-full items-baseline gap-2 rounded-xl px-2.5 py-1.5 text-left aria-selected:bg-foreground/10"
                        onMouseDown={(event) => {
                          event.preventDefault();
                          complete(command);
                        }}
                      >
                        <span className="font-mono text-xs">/{command.name}</span>
                        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{command.description}</span>
                      </button>
                    ))}
                  </div>
                )}
                <PendingFiles pending={pending} onRemove={remove} />
                <Textarea
                  ref={composerRef}
                  autoFocus={focusComposer}
                  onSelect={event => rememberSelection(event.currentTarget)}
                  className="max-h-60 min-h-14 rounded-2xl border-0 bg-transparent px-4 pt-3.5 text-[15px] shadow-none md:text-[15px] focus-visible:ring-0 dark:bg-transparent"
                  aria-label="Message" title={sendHint(view)}
                  value={draft}
                  placeholder={!view.turnRunning ? "Message the main agent" : view.followUp === "steer" ? "Add to what it is doing" : "Add a message; it goes when this turn ends"}
                  onChange={(event) => setDraft(event.target.value)}
                  onPaste={(event) => {
                    // A pasted screenshot arrives as a file; pasted text stays text.
                    const files = Array.from(event.clipboardData?.files ?? []);
                    if (files.length) {
                      event.preventDefault();
                      attach(files);
                      return;
                    }
                    // Spec 70: a long paste, such as a log, goes as a text file instead.
                    const text = event.clipboardData?.getData("text/plain") ?? "";
                    if (view.pasteAsFileLines > 0 && text.split("\n").length >= view.pasteAsFileLines) {
                      event.preventDefault();
                      attach([new File([text], "pasted.txt", { type: "text/plain" })]);
                    }
                  }}
                  onKeyDown={(event) => {
                    if (commands.length > 0) {
                      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                        event.preventDefault();
                        setPick((at) => (at + (event.key === "ArrowDown" ? 1 : commands.length - 1)) % commands.length);
                        return;
                      }
                      if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
                        event.preventDefault();
                        const chosen = commands[pick % commands.length];
                        if (chosen) complete(chosen);
                        return;
                      }
                    }
                    // Spec 69: Up in an empty box brings back the last message, to send again or change.
                    if (event.key === "ArrowUp" && !draft && lastSent?.text) {
                      event.preventDefault();
                      setDraft(lastSent.text);
                      return;
                    }
                    // Enter sends, also while a turn runs (spec 73: into the turn or after it, as
                    // threads.followUp says; Ctrl+Enter does the other); Shift+Enter is a new line.
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      send(event.ctrlKey || event.metaKey);
                    }
                  }}
                />
                <div className="flex flex-wrap items-center gap-2 px-2.5 pb-2.5">
                  <AttachButton onFiles={attach} />
                  <ChoiceMenus meta={view.meta} choice={choice} onChoice={onChoice} agents={agents} onSwitchAgent={onSwitchAgent} busy={activeWork} />
                  <ContextMeter view={view} onCompact={onCompact} />
                  <span className="sr-only">{sendHint(view)}</span>
                  <div className="ml-auto flex items-center gap-2">
                    {(view.turnRunning || (activeWork && onPause)) && !held && (
                      <Button variant="ghost" size="icon-sm" className="rounded-full text-destructive" aria-label="Stop"
                        title={onPause ? "Pause this thread and its workers" : "Stop this turn"} disabled={pausing}
                        onClick={event => {
                          if (!onPause) return void onStop().then(takeBack);
                          const button = event.currentTarget;
                          button.disabled = true;
                          void pause().finally(() => { button.disabled = false; });
                        }}>
                        <IconPlayerStopFilled />
                      </Button>
                    )}
                    {(!view.turnRunning || ready) && (
                      <button type="button" className={cn(buttonVariants({ size: "icon-sm" }), "rounded-full")} data-slot="button" aria-label="Send" onClick={() => send()} disabled={!ready}>
                        <IconArrowUp />
                      </button>
                    )}
                  </div>
                </div>
              </DropZone>}
            </div>
          </footer>
        </div>
        {previewOpen && <ThreadPreview title={view.meta.title} key={threadId} thread={threadId} items={view.items} close={() => showPreview(false)} send={async (text, files = []) => (await onSend(text, await Promise.all(files.map(file => onAttach(file))))) !== false} />}
        {pinned && (
          <aside aria-label="Pinned visual" className="order-first flex shrink-0 flex-col px-6 pt-3 @min-[56rem]:order-last @min-[56rem]:w-[min(42%,36rem)] @min-[56rem]:pb-6 @min-[56rem]:pl-0">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>Pinned visual</span>
              {hasWork && <Button variant="ghost" size="xs" className="hidden @min-[56rem]:inline-flex" onClick={() => { setDetails(true); pin(null); }}>Show work</Button>}
            </div>
            <div ref={setPanel} className="pinned-content h-[var(--visual-height,28dvh)] max-h-[28dvh] min-h-0 @min-[56rem]:h-auto @min-[56rem]:max-h-none @min-[56rem]:flex-1" />
          </aside>
        )}
        {/* Keep open worker transcripts when a visual temporarily occupies the panel. */}
        <aside
          className={cn(
            // The card is pinned to the right edge, so while its column grows it slides in whole instead of being cut off.
            "hidden shrink-0 justify-end overflow-x-hidden overflow-y-auto transition-[width,opacity] duration-150 ease-out motion-reduce:transition-none",
            details && !pinned && "@min-[56rem]:flex",
            hasWork ? "w-78 opacity-100" : "w-0 opacity-0",
          )}
        >
          {hasWork && (
            <div className="shrink-0 py-6 pr-6">
              <WorkCard view={view} review={review} Item={WorkerItem} onStop={onStopWorker} onMessage={onMessageWorker} onRestart={onRestartWorker} models={agents} />
            </div>
          )}
        </aside>
        {review && <ReviewDialog review={review} title={view.meta.title} />}
      </div>
    </div>
      </AnnotationContext.Provider>
    </MediaContext.Provider>
    </ProjectRouting>
    </ThreadReplies>
  );
}
