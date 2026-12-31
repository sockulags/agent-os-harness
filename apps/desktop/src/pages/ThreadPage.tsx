import { StepSummary } from "./StepSummary";
import { usePause } from "./usePause";
import { useLaunchDelivery } from "./launchDelivery";
import { ThreadPreview } from "./ThreadPreview";
import { useFilePane } from "@/files/useFilePane";
import { useThreadFiles } from "./useThreadFiles";
import { useReadingPosition } from "./useReadingPosition";
import { useHistoryWindow } from "./useHistoryWindow";
import { RunningTurn } from "./LiveWords";
import { WaitingMessages, type WaitingMessage } from "./WaitingMessages";
import { BackgroundWork } from "./Working";
import { ProjectSheet, type ProjectPlace, useAnswerHistory } from "./projects/place";
import { FeedbackJump } from "./projects/FeedbackJump";
import { FeedbackContext, useFeedback } from "./projects/ProjectFeedback";
import { SquadContext, useSquad } from "./projects/squad/Squad";
import { projectTranscript } from "./projects/projectTranscript";
import { unpack } from "./projects/feedback";
import { fromChat, isNews, OpenThread } from "./projects/news";
import { ThreadMenu } from "./ThreadMenu";
import { MessageField } from "./MessageField";
import { wordScope } from "@/dictation/words";
import { DictateButton, useDictation } from "./Dictation";
import { SkillList, SkillNames, SkillProblem, useSkillPicker } from "@/components/skill-picker";
import type { SkillCommand } from "@/lib/skills";
import { GitView } from "./GitView";
import { sends, touch } from "@/lib/touch";
import { short, compact, sendHint } from "./threadLabels";
import { backgroundCount, isCommand, status } from "./runStatus";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import { appendDraft, Bookmarks, ThreadNavigation, useDraft, useHistoryActions, useThreadNavigation } from "./ThreadNavigation";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ThreadChoice } from "../contracts/ThreadChoice";
import type { MediaFile } from "../contracts/MediaFile";
import type { ThreadItem } from "../contracts/ThreadItem";
import type { ThreadView } from "../contracts/ThreadView";
import { StoppedNotices, TroubleNotices, RESUME_MESSAGE } from "./ThreadNotices";
import { ThreadFolder, threadFolder, ProjectRouting, type ProjectApi } from "./ProjectButton";
import { IconLayoutSidebarRight, IconArrowDown, IconArrowUp, IconPencil, IconPlayerStopFilled } from "@tabler/icons-react";
import { VisualPinContext } from "@/components/visual-pin";
import { DraftContext } from "@/components/visual/choice";
import { AnnotationContext } from "@/components/annotate";
import { AttachButton, DropZone, MediaContext, PendingFiles, type MediaActions } from "@/components/media";
import { ErrorText } from "@/components/page";
import { menuItems, RenameField, type ThreadActions } from "@/components/thread-row";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { ThreadHold } from "@/components/thread-hold";
import { Button, buttonVariants } from "@/components/ui/button";
import { ContextMeter as Meter } from "./ContextMeter";
import { RAISED } from "@/lib/glass";
import { cn } from "@/lib/utils";
import { useAnswering, useCardContext } from "./useAnswering";
import { FailedTurn } from "./FailedTurn";
import { PinnedVisual } from "./PinnedVisual";
import { WaitingBar } from "./WaitingBar";
import { TurnResult, WorkingTreeReview } from "./TurnResult";
import { QuotaNotice } from "./QuotaNotice";
import { ComposerLine, FolderTrouble, useFolderTrouble } from "./ComposerLine";
import { WorkCard, WorkChip } from "./WorkCard";
import { ReviewDialog, useThreadReview, type LoadArtifact, type LoadReview } from "./ThreadReview";
import { ChoiceMenus } from "./ChoiceMenus";
import { HistoryItem, Item, ThreadReplies } from "./ThreadItems";

interface Props {
  place?: ProjectPlace;
  focusComposer?: boolean;
  projectApi?: ProjectApi & Partial<Pick<import("../api").Api, "onThreadLive" | "sendLater" | "providerUsage" | "refreshProviderUsage" | "folderTrouble">>;
  view: ThreadView;
  onReview?: LoadReview;
  onArtifact?: LoadArtifact;
  /** The user's message with the files attached to it (spec 68). */
  /** Spec 73: `other` while a turn runs: wait if Send goes into the turn, or the other way round. */
  /** `at` keeps the message in the thread until that time, in Unix seconds. */
  onSend(message: string, attachments: MediaFile[], other?: boolean, at?: number, reply?: import('../contracts/ProjectReply').ProjectReply, squad?: import("../contracts/SquadSelection").SquadSelection): void | Promise<boolean>;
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
  /** Spec 71: the user's words for one worker. */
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
  playbooks?: SkillCommand[];
  /** Spec 70: a new thread with the same folder and first message. */
  /** The project a separate worktree came from. */
  origin?: string;
  onRerun?(): void;
  onMove?(): void;
  /** The thread as the list knows it, for what its menu can do. */
  row?: ThreadRow;
  actions?: ThreadActions;
  /** The window buttons sit at the header's right end, so the header leaves them room. */
  headerInset?: boolean;
}
const ContextMeter = memo(Meter);
const NO_SKILLS: SkillCommand[] = [];
export function ThreadPage({
  place,
  focusComposer, projectApi, view: snapshot, onReview,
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
  playbooks = NO_SKILLS,
  origin,
  onRerun,
  onMove,
  row,
  actions: threadActions,
  headerInset = false,
}: Props) {
  const view = useMemo(() => projectTranscript(snapshot), [snapshot]);
  const threadId = view.meta.id;
  const answers = useAnswerHistory(place?.history, view.items);
  const recovery = useLaunchDelivery(threadId, submitMessage);
  const onSend = useMemo<Props["onSend"]>(() => recovery ? () => Promise.resolve(false) : submitMessage, [recovery, submitMessage]);
  const [asked, setAsked] = useState<{ worker: string } | null>(null);
  const [pinned, pin] = useState<string | null>(null);
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const visual = useMemo(() => ({ pinned, pin, panel }), [pinned, panel]);
  const [previewOpen, showPreview] = useState(false);
  const held = Boolean(view.run.userPaused);
  const activeWork = view.turnRunning || backgroundCount(view) > 0;
  const [draft, setDraft, restoreDraft] = useDraft(threadId);
  const navigation = useThreadNavigation(threadId);
  const [editing, setEditing] = useState<string | null>(null);
  const { pending, saving, save, remove, restore, attachFiles: attach, attachError, acknowledge } = useThreadFiles(threadId, media.src, onAttach);
  const actions = useMemo<MediaActions>(() => ({ ...media, thumbnails: view.thumbnails, tableRows: view.tableRows }), [media, view.thumbnails, view.tableRows]);
  const WorkerItem = useMemo(() => ({ item }: { item: ThreadItem }) => <Item item={item} onAnswer={onAnswer} />, [onAnswer]);
  const block = view.run.blocked;
  const answering = useAnswering(view, draft);
  const { itemsRef, contentRef, composerRef, details, setDetails, showJump, toBottom: scrollDown, readHistory, rememberPosition, rememberSelection } =
    useReadingPosition(threadId, view.items.length + view.queued.length, draft);
  const feedback = useFeedback(threadId, place?.history, view.items, useCallback(() => { setEditing(null); composerRef.current?.focus(); }, [composerRef]));
  const squad = useSquad(place?.squad, view.items, draft, !feedback.reply && !answering.card && editing === null);
  const history = useHistoryWindow(view, itemsRef);
  const { first, end: drawnEnd, latest } = history;
  const toBottom = () => { latest(); scrollDown(); };
  const field = useMemo(() => ({ draft, setDraft, focus: () => composerRef.current?.focus() }), [draft, setDraft, composerRef]);
  const files = useFilePane({ view, api: projectApi, agents, field, send: text => onSend(text, []), onOpen: () => { pin(null); setDetails(false); showPreview(false); } });
  const { close: closeFiles, pick: pickFile } = files;
  const skills = useSkillPicker(playbooks, draft, setDraft, composerRef);
  const { lastSent, hasTurn } = useHistoryActions(view.items);
  const end = view.items.at(-1);
  const failed = !view.turnRunning && lastSent?.text && end?.type === "error" && end.message;
  const told = Boolean(failed) && !held && !view.uncertain;
  const hasTasks = view.workers.length > 0 || view.plan.length > 0 || view.subagents.some((helper) => !isCommand(helper))
    || Boolean(view.run.acceptance || view.run.qualityIssue);
  const review = useThreadReview(view, onReview, onArtifact, details || Boolean(place?.side) || answering.allowing || (!hasTasks && !view.turnRunning && Boolean(view.run.run || view.meta.project)));
  // What stands under the answer already leads to the changes, so they alone need no panel.
  const hasWork = hasTasks || Boolean(review?.hasRows && !review.onlyChanges);
  const showSide = Boolean(place?.side) && !previewOpen && !pinned && !files.pane;
  const ownPanel = hasWork && !place?.side;
  const side = place?.side?.(hasWork && <WorkCard view={view} asked={asked} review={review} Item={WorkerItem} onStop={onStopWorker} onMessage={onMessageWorker} onRestart={onRestartWorker} models={agents} className="mb-4 w-full bg-transparent p-0 shadow-none ring-0 backdrop-blur-none dark:bg-transparent dark:shadow-none" />);
  const send = (other = false, at?: number) => {
    const typed = draft.trim();
    if (recovery || held || pausing || saving || attachError) return;
    if (!typed && pending.length === 0) return;
    if (squad.stale || feedback.needsChoice || (feedback.reply && !typed)) return;
    if (!feedback.reply && answering.card && pending.length === 0 && at === undefined && editing === null && !typed.startsWith("/")) {
      onAnswer(answering.card.id, answering.answer(typed)!);
      setDraft("");
      return toBottom();
    }
    const message = editing !== null && typed ? `Instead of my earlier message ("${short(editing, 80)}"), I mean:\n\n${typed}` : typed;
    const files = pending.map((entry) => entry.file);
    const sent = feedback.reply ? onSend(message, files, other, undefined, feedback.reply) : at !== undefined ? onSend(message, files, false, at) : squad.send(choice =>
      choice ? onSend(message, files, other && view.turnRunning, undefined, undefined, choice) : other && view.turnRunning ? onSend(message, files, true) : onSend(message, files));
    if (feedback.reply) feedback.clear();
    void sent?.then((accepted) => {
      if (accepted !== false) return;
      if (feedback.reply) feedback.restore();
      restoreDraft(message);
      restore(files);
    });
    setDraft("");
    remove();
    setEditing(null);
    toBottom();
  };
  const dictation = useDictation(draft, setDraft, composerRef, send, wordScope(origin ?? view.meta.project, view.meta.member?.project, place?.squad?.name ?? place?.home));
  const showWorker = (worker: string) => { pin(null); setDetails(true); setAsked({ worker }); };
  const clearReply = feedback.clear;
  const edit = useCallback((text: string) => {
    clearReply();
    setEditing(text);
    setDraft(text);
    composerRef.current?.focus();
  }, [composerRef, setDraft, clearReply]);
  const spare = agents?.find(({ available, provider }) => available && provider !== view.meta.provider)?.provider;
  const rows = useMemo(() => view.items.slice(first, drawnEnd ?? (told ? -1 : undefined)).map((item, index) => (
    <HistoryItem key={item.type === "card" ? `card:${item.id}` : first + index} item={item} onAnswer={onAnswer} onDismiss={onDismiss} onUndo={onUndoSetting} onEdit={edit} />
  )), [first, drawnEnd, told, view.items, onAnswer, onDismiss, onUndoSetting, edit]);
  const takeBack = (messages: WaitingMessage[]) => {
    restoreDraft(messages.map(item => item.text).filter(Boolean).join("\n\n"));
    restore(messages.flatMap(item => item.attachments));
  };
  const { stop, pausing, pauseError } = usePause(threadId, onPause, () => onStop().then(takeBack));
  // Sending the same task again could do the finished half twice.
  const begun = failed && snapshot.items.slice(snapshot.items.lastIndexOf(lastSent)).some(item => item.type === "agent" || item.type === "tool" || item.type === "activity");
  const openGit = useRef<() => void>(null);
  const openFolder = useRef<() => void>(null);
  const [serversWait, setServersWait] = useState(false);
  const hasGit = Boolean(view.meta.project && projectApi?.gitProject);
  const projectControls = useMemo(() => <>
    {hasGit && projectApi && (
      <GitView key={threadId} opener={openGit} api={projectApi} view={view} src={media.src}
        prepare={text => appendDraft(threadId, text)}
        send={async text => (await onSend(text, [])) !== false} />
    )}
    {projectApi?.projectContext && <ThreadFolder api={projectApi} meta={view.meta} origin={origin} opener={openFolder} onWaiting={setServersWait} />}
  </>, [view, threadId, hasGit, projectApi, origin, media.src, onSend]);
  const folder = projectApi?.projectContext ? threadFolder(view.meta, origin) : undefined;
  const [renaming, setRenaming] = useState(false);
  const { setOpen: setFinding } = navigation;
  const stoppable = (view.turnRunning || (activeWork && Boolean(onPause))) && !held;
  const menu = useMemo(() => <ThreadMenu
    onStop={stoppable && answering.waits ? () => void stop() : undefined}
    onGit={hasGit ? () => openGit.current?.() : undefined}
    folder={folder === undefined ? undefined : { name: folder, waiting: serversWait, open: () => openFolder.current?.() }}
    onPreview={() => { closeFiles(); pin(null); setDetails(false); showPreview(true); }} onFiles={pickFile}
    onFind={() => setFinding(true)}
    onReport={review && (review.hasRows || view.run.run || view.workers.some(worker => worker.role === "reviewer")) ? () => review.show(review.hasRows && review.onlyChanges ? "Changes" : "Report") : undefined}
    own={row && threadActions && menuItems(row, threadActions, () => setRenaming(true)).filter(({ label }) => ["Pin", "Unpin", "Rename", "Archive"].includes(label))}
    onRerun={!block && !view.turnRunning && hasTurn ? onRerun : undefined} onMove={onMove} />, [stop, stoppable, answering.waits, review, view, block, hasTurn, onRerun, onMove, hasGit, folder, serversWait, setDetails, setFinding, row, threadActions, closeFiles, pickFile]);
  const trouble = useFolderTrouble(view.meta.project, projectApi?.folderTrouble);
  // While a question waits, a phone needs the room for it more than for the buttons.
  const [opened, setOpened] = useState(false);
  const small = answering.waits && !opened && !draft && pending.length === 0;
  const cards = useCardContext(answering, view, review, projectApi, showWorker);
  const ready = !squad.stale && !feedback.needsChoice && (!feedback.reply || !!draft.trim()) && !recovery && !saving && !attachError && (Boolean(draft.trim()) || pending.length > 0);
  return files.wrap(
    <ThreadReplies value={cards}>
    <ProjectRouting id={threadId} api={projectApi} project={view.meta.project}>
    <SquadContext.Provider value={squad.context}><MediaContext.Provider value={actions}>
      <AnnotationContext.Provider value={save}>
    <div data-project-chat={place?.side ? "" : undefined} className="@container flex h-full min-h-0 flex-col">
      <header className={cn("relative flex min-h-12 shrink-0 items-center gap-2 border-b border-foreground/8 pl-12 pr-2 @max-[34rem]:flex-wrap @max-[34rem]:gap-x-1 @max-[34rem]:gap-y-0 @max-[34rem]:px-0 @max-[34rem]:before:h-12 @max-[34rem]:before:w-11 @max-[34rem]:before:shrink-0",
        /* Solid top edge for the iOS status bar. */ place && "pointer-coarse:max-sm:sticky pointer-coarse:max-sm:top-0 pointer-coarse:max-sm:bg-stone-50 dark:pointer-coarse:max-sm:bg-stone-950",
        headerInset && "pr-36 @max-[34rem]:after:ml-auto @max-[34rem]:after:w-36 @max-[34rem]:after:shrink-0")} data-tauri-drag-region>
        {place?.back}
        {renaming && threadActions ? <div className="w-80 max-w-[60%] min-w-0"><RenameField title={view.meta.title} onDone={(title) => {
          setRenaming(false);
          if (title) threadActions.rename(threadId, title);
        }} /></div> : <h1
          data-tauri-drag-region
          className="min-w-0 truncate font-heading text-sm font-semibold @max-[34rem]:order-last @max-[34rem]:basis-full @max-[34rem]:px-4 @max-[34rem]:mb-2 @max-[34rem]:line-clamp-3 @max-[34rem]:leading-5 @max-[34rem]:whitespace-normal @max-[34rem]:wrap-anywhere"
          title={[
            view.meta.project ?? "no folder",
            `${compact(view.inputTokens)} in / ${compact(view.outputTokens)} out`,
            view.run.run ? `${status(view.run)} (run ${view.run.run}, ${view.run.journey ?? "no journey"}, ${view.run.stage ?? "no stage"})` : null,
            view.meta.title,
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          {place?.home && <span className="hidden truncate text-xs leading-4 font-normal text-muted-foreground @max-[34rem]:block">{place.home}</span>}
          {view.meta.title}
        </h1>}
        {view.isolatedWorktree && (
          <span className="shrink-0 rounded border border-current/20 px-1.5 py-0.5 text-xs text-muted-foreground @max-[34rem]:hidden"
            title={`This thread works in its own copy of the folder. Its changes stay there until you merge them.\n${view.meta.project}`}>
            Own working copy
          </span>
        )}
        {projectControls}
        {menu}
        {ownPanel && (
          <WorkChip view={view} asked={asked} review={review} onOpen={pinned ? () => pin(null) : undefined} Item={WorkerItem} onStop={onStopWorker} onMessage={onMessageWorker} onRestart={onRestartWorker} models={agents} bare={Boolean(place?.home)} className="@min-[56rem]:hidden" />
        )}
        {place?.side && <ProjectSheet name={view.meta.title} className={showSide ? "@min-[56rem]:hidden" : undefined}>{side}</ProjectSheet>}
        {ownPanel && (
          <Button size="xs" variant="ghost" className="ml-auto hidden h-7 rounded-lg text-muted-foreground @min-[56rem]:inline-flex"
            aria-label="Work details" title="Work details" aria-expanded={details && !pinned && !files.pane}
            onClick={() => { setDetails(!details || Boolean(pinned || files.pane)); pin(null); closeFiles(); }}>
            <IconLayoutSidebarRight className="size-4" />
            Details
          </Button>
        )}
      </header>
      <StepSummary view={view} />
      <div className="relative flex min-h-0 flex-1 flex-col @min-[56rem]:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <ThreadNavigation navigation={navigation} thread={threadId} items={view.items} content={contentRef} history={history} told={told} onNavigate={readHistory} />
          <div
            className={cn("min-h-0 flex-1 overflow-y-auto px-4 sm:px-8", !pinned && "fade-bottom")}
            ref={itemsRef}
            onScroll={event => rememberPosition(event.currentTarget, drawnEnd !== null)}
          >
            <div className="mx-auto flex max-w-3xl flex-col gap-3 pt-6 pb-6 [&_[data-thread-match]]:rounded-lg [&_[data-thread-match]]:outline-2 [&_[data-thread-match]]:outline-offset-4 [&_[data-thread-match]]:outline-primary/50" ref={contentRef}>
              {first > 0 && <button type="button" ref={history.sentinel} onClick={history.earlier}
                className="self-center text-xs text-muted-foreground hover:text-foreground">Show earlier messages</button>}
              <Bookmarks.Provider value={navigation.bookmarks}>
                <VisualPinContext.Provider value={visual}><DraftContext value={field}>
                  <FeedbackContext.Provider value={feedback.value}><OpenThread.Provider value={place?.open ?? null}><SkillNames.Provider value={skills.names}><WorkingTreeReview value={review ? () => review.show("Changes") : null}>{answers.insert(rows, first)}</WorkingTreeReview></SkillNames.Provider></OpenThread.Provider></FeedbackContext.Provider>
                </DraftContext></VisualPinContext.Provider>
              </Bookmarks.Provider>
              {drawnEnd !== null && <button type="button" ref={history.endSentinel} onClick={history.later}
                className="self-center text-xs text-muted-foreground hover:text-foreground">Show later messages</button>}
              {/* What stands under the last message waits until that message is drawn. */}
              <div className={drawnEnd === null ? "contents" : "hidden"}>
                <FeedbackContext.Provider value={feedback.value}>{place?.questions?.(readHistory, answers.reply)}</FeedbackContext.Provider>
              {told && failed && lastSent && (
                <FailedTurn why={failed} provider={view.meta.provider} begun={Boolean(begun)} files={review?.data?.files.length ?? 0} onFiles={() => review?.show("Changes")}
                  onRetry={() => begun ? onSend(RESUME_MESSAGE, []) : feedback.retry(lastSent.text, lastSent.attachments, onSend)}
                  other={spare && onSwitchAgent ? { provider: spare, take: () => onSwitchAgent(spare, null) } : undefined} />
              )}
              <StoppedNotices view={view} held={held} onSend={onSend} />
              {!held && <TurnResult view={view} onSend={onSend} />}
              {!held && !view.turnRunning && !view.interrupted && <BackgroundWork view={view} />}
              {view.turnRunning && <RunningTurn view={view} subscribe={projectApi?.onThreadLive} />}
              <TroubleNotices view={view} held={held || answering.allowing} showWorker={showWorker} onSend={onSend} onSteer={onSteer} onStopWorker={onStopWorker}
                stopTurn={() => void onStop().then(takeBack)} />
              </div>
            </div>
          </div>
          <footer className="relative px-4 pb-1 sm:px-8">
            <div className="pointer-events-none has-[[role=status]]:[&>button]:hidden has-[[data-asks]]:[&>button]:hidden absolute inset-x-4 bottom-full mx-auto mb-3 flex max-w-3xl flex-col gap-2 sm:inset-x-8">
              {showJump && (
                <Button variant="secondary" size="xs" onClick={toBottom}
                  className="pointer-events-auto mx-auto flex w-fit rounded-full bg-popover shadow-md ring-1 ring-foreground/10">
                  <IconArrowDown data-icon="inline-start" />Latest
                </Button>
              )}
              <WaitingBar view={view} viewport={itemsRef} reach={history.reach} drawn={`${first}:${drawnEnd}`} onNavigate={readHistory} onAnswer={onAnswer}
                showWorker={showWorker} />
            </div>
            <div className="mx-auto flex max-w-3xl flex-col gap-2 [&>:last-child]:-mt-1.5">
              {feedback.value && <FeedbackJump feedback={feedback.value} viewport={itemsRef} reach={history.reach} drawn={`${first}:${drawnEnd}`} navigate={readHistory} />}
              <WaitingMessages view={view} held={held} pausing={pausing} onSteer={onSteer}
                onUnqueue={onUnqueue} takeBack={texts => restoreDraft(texts.join("\n\n"))} dismiss={projectApi?.dismissDelivery}
                restore={restore} />
              {recovery}
              {place?.notice}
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
              {!held && (feedback.banner ?? squad.notice ?? (editing === null && answering.note))}
              {editing !== null && (
                <div className="flex items-center gap-2 px-3 text-xs text-muted-foreground">
                  <IconPencil className="size-3.5" />
                  <span className="min-w-0 flex-1 truncate">Changing an earlier message; the agent redoes from it</span>
                  <Button variant="ghost" size="xs" className="h-5 px-1.5" onClick={() => {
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
              {!held && <DropZone className={cn("@container/composer relative flex flex-col rounded-2xl transition-shadow focus-within:ring-2 focus-within:ring-teal-600/50", RAISED, trouble && "*:not-first:invisible")} onFiles={attach}>
                {trouble && <FolderTrouble text={trouble} project={view.meta.project} />}
                <SkillList picker={skills} />
                <SkillProblem picker={skills} />
                <PendingFiles pending={pending} onRemove={remove} />
                <MessageField
                  thread={threadId} setDraft={setDraft} attach={attach} pasteLimit={view.pasteAsFileLines}
                  conversation={!activeWork && !answering.waits && !feedback.reply && editing === null && !recovery && !block &&
                    !view.uncertain && !pending.length && !saving && !attachError && !view.queued.length ? view.items : undefined}
                  picker={skills} field={composerRef} dictation={dictation}
                  autoFocus={focusComposer} autoComplete="off"
                  onSelect={event => rememberSelection(event.currentTarget)} onFocus={() => setOpened(true)}
                  className={cn("message-field max-h-60 min-h-14 rounded-2xl border-0 bg-transparent px-4 pt-3.5 text-[0.9375rem] shadow-none md:text-[0.9375rem] focus-visible:ring-0 dark:bg-transparent", small && "max-sm:min-h-12 max-sm:py-3 max-sm:pr-14")}
                  aria-label="Message" title={answering.card && !feedback.reply ? "Enter answers the question" : sendHint(view)}
                  value={draft}
                  placeholder={feedback.reply ? 'Write a reply' : answering.hint}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowUp" && !draft && lastSent?.text && !isNews(lastSent.text) && fromChat(lastSent.text) === null) {
                      event.preventDefault();
                      setDraft(feedback.value ? unpack(lastSent.text).text : lastSent.text);
                      return;
                    }
                    if (sends(event)) {
                      event.preventDefault();
                      dictation.send(!touch() && (event.ctrlKey || event.metaKey));
                    }
                  }}
                />
                <div className={cn("flex items-center gap-2 px-2.5 pb-2.5 @max-[33rem]/composer:gap-0.5 @max-[33rem]/composer:px-2 @max-[33rem]/composer:pb-2", small && "max-sm:absolute max-sm:right-0 max-sm:inset-y-0 max-sm:!pb-0 max-sm:[&>:not(:last-child)]:hidden max-sm:[&_[aria-label=Send]]:hidden")}>
                  <AttachButton onFiles={attach} />
                  <ChoiceMenus meta={view.meta} choice={choice} onChoice={onChoice} agents={agents} onSwitchAgent={onSwitchAgent} busy={activeWork} usage={projectApi} />
                  {/* Beside both Stop and Send a phone has no room for it, and it is back when the agent is done. */}
                  <span className={cn("flex", activeWork && "@max-[24rem]/composer:hidden")}><ContextMeter view={view} onCompact={onCompact} /></span>
                  <span className="sr-only">{answering.card && !feedback.reply ? "Enter answers the question" : sendHint(view)}</span>
                  <div className="ml-auto flex shrink-0 items-center gap-2 @max-[33rem]/composer:gap-0.5">
                    {stoppable && !answering.waits && (
                      <Button variant="ghost" size="icon-sm" className="rounded-full bg-foreground/10" aria-label="Stop"
                        title={onPause ? "Pause this thread and its workers" : "Stop this turn"} disabled={pausing}
                        onClick={event => {
                          const button = event.currentTarget;
                          button.disabled = true;
                          void stop().finally(() => { button.disabled = false; });
                        }}>
                        <IconPlayerStopFilled />
                      </Button>
                    )}
                    <DictateButton dictation={dictation} />
                    <button type="button" className={cn(buttonVariants({ size: "icon-sm" }), "rounded-full")} data-slot="button" aria-label="Send" onClick={() => dictation.send()} disabled={!ready}>
                        <IconArrowUp />
                      </button>
                  </div>
                </div>
              </DropZone>}
              <ComposerLine>
                {!held && !trouble && <QuotaNotice source={projectApi} provider={view.meta.provider}
                  others={(agents ?? []).filter(agent => agent.available && agent.provider !== view.meta.provider).map(agent => agent.provider)}
                  onSwitch={activeWork ? undefined : onSwitchAgent}
                  later={!squad.custom && !feedback.reply && projectApi?.sendLater && !activeWork ? { ready, send: at => send(false, at) } : undefined} />}
              </ComposerLine>
            </div>
          </footer>
        </div>
        {previewOpen && <ThreadPreview title={view.meta.title} key={threadId} thread={threadId} items={view.items} close={() => showPreview(false)} send={async (text, files = []) => (await onSend(text, await Promise.all(files.map(file => onAttach(file))))) !== false} />}
        {files.pane}
        {pinned && <PinnedVisual setPanel={setPanel} onWork={hasWork ? () => { setDetails(true); pin(null); } : undefined} />}
        {showSide && <aside aria-label="Project" className="hidden w-76 shrink-0 overflow-y-auto border-l border-foreground/8 px-1.5 @min-[56rem]:block">{side}</aside>}
        {/* Keep open worker transcripts when a visual temporarily occupies the panel. */}
        <aside
          className={cn(
            // The card is pinned to the right edge, so while its column grows it slides in whole instead of being cut off.
            "hidden shrink-0 justify-end overflow-x-hidden overflow-y-auto transition-[width,opacity] duration-150 ease-out motion-reduce:transition-none",
            details && !pinned && !files.pane && "@min-[56rem]:flex",
            ownPanel ? "w-78 opacity-100" : "w-0 opacity-0",
          )}
        >
          {ownPanel && (
            <div className="shrink-0 py-6 pr-6">
              <WorkCard view={view} asked={asked} review={review} Item={WorkerItem} onStop={onStopWorker} onMessage={onMessageWorker} onRestart={onRestartWorker} models={agents} />
            </div>
          )}
        </aside>
        {review && <ReviewDialog review={review} title={view.meta.title} api={projectApi} send={async text => (await onSend(text, [])) !== false} />}
      </div>
    </div>
      </AnnotationContext.Provider>
    </MediaContext.Provider></SquadContext.Provider>
    </ProjectRouting>
    </ThreadReplies>
  );
}
