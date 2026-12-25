import { threadSelection } from "./threadSelection";
import { refreshQueue, reuseRows } from "./threadRefresh";
import { ProjectGit } from "./pages/ProjectGit";
import { clearNew, recoverNew, saveNew } from "./pages/composeState";
import { ThinkAloud, useListening, useThinkStore } from "./pages/ThinkAloud";
import { useWorkspace } from "./pages/useWorkspace";
import { useThreadMedia } from "./useThreadMedia";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconLayoutSidebar, IconMenu2 } from "@tabler/icons-react";
import type { Api } from "./api";
import { SoftLight } from "./SoftLight";
import { read, write } from "./pages/localDraft";
import type { SettingsSection } from "./components/settings-dialog";
import { AppSettings } from "./AppSettings";
import { ErrorBoundary } from "./components/error-boundary";
import { ArchivedNotice, HealthNotice, type Archived } from "./components/notices";
import { useProviders } from "./useProviders";
import { ThreadTools } from "./components/thread-tools";
import { Attention, needsLook, waitingCount, withAnswers } from "./components/attention";
import { Sidebar } from "./components/sidebar";
import { ShortcutList, useShortcuts } from "./components/shortcuts";
import type { ThreadActions } from "./components/thread-row";
import { WindowControls } from "./components/window-controls";
import { useSkills } from "./pages/SkillsPage";
import type { ThreadRow } from "./contracts/ThreadRow";
import { recentProjects } from "./lib/project";
import { useThreadSnapshot, useRerun, type Main } from "./useThreadSnapshot";
import type { Trust } from "./contracts/Trust";
import type { WindowShell } from "./contracts/WindowShell";
import { cn, message } from "./lib/utils";
import { NewThreadPage } from "./pages/NewThreadPage";
import { RESUME_MESSAGE } from "./pages/ThreadNotices";
import { LaunchSurface, type Launch } from "./pages/LaunchSurface";
import { MarkdownCache } from "./components/markdown";
import { receiveAnnotation } from "./pages/useThreadFiles";
import { ThreadResults } from "./components/thread-results";
import { MoveThread } from "./pages/projects/MoveThread";
import { NewProject } from "./pages/projects/NewProject";
import { ProjectCards } from "./pages/projects/ProjectCards";
import { ProjectList } from "./pages/projects/ProjectList";
import { projectPlace } from "./pages/projects/place";
import { useProjects } from "./pages/projects/useProjects";
import { ThreadPage } from "./pages/ThreadPage";

/** What opens first: the start page, a thread, or a section of the settings dialog over the start page. */
type Page = Main | { kind: SettingsSection };
const NO_ROWS: ThreadRow[] = [];
const isSection = (page: Page): page is { kind: SettingsSection } => page.kind !== "new" && page.kind !== "thread";

export function App({ api, initial = { kind: "new" }, restore = false }: { api: Api; initial?: Page; restore?: boolean }) {
  const [version, setVersion] = useState<string | null>(null);
  const [tool, setTool] = useState<"inbox" | "conflicts" | null>(null);
  const { dialog, setDialog, compact, drawer, setDrawer, sidebarVisible, toggleSidebar } =
    useWorkspace(restore, isSection(initial) ? initial.kind : null);
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [rowsRead, setRowsRead] = useState(false);
  // The start page waits for the first answer, so that its field does not move when the threads arrive.
  const [rowsAsked, setRowsAsked] = useState(false);
  const [writing, setWriting] = useState(false);
  const [shell, setShell] = useState<WindowShell>({ glass: false, customFrame: false });
  const [shellKnown, setShellKnown] = useState(false);
  const providers = useProviders(api);
  const { choices } = providers;
  const [archived, setArchived] = useState<Archived | null>(null);
  const [defaultTrust, setDefaultTrust] = useState<Trust>("standard");
  const [error, setError] = useState<string | null>(null);
  const { page, setPage, view, setView, pendingId, setPendingId, selectThread, surface, launch, focusThread, setFocusThread, openId, reload } =
    useThreadSnapshot(api, isSection(initial) ? { kind: "new" } : initial, setError);
  const { list: projects, refresh: refreshProjects } = useProjects(api, setError);
  const [newProject, setNewProject] = useState(false);
  const [moving, setMoving] = useState<ThreadRow | null>(null);
  const [update, setUpdate] = useState<string | null>(null);
  const media = useThreadMedia(api, setError);
  useEffect(() => api.onViewerAnnotation?.(receiveAnnotation), [api]);
  const refreshList = useMemo(() => {
    const changed = new Set<string>();
    let full = true;
    const refresh = refreshQueue(() => {
      const ids = full ? undefined : [...changed];
      changed.clear();
      full = false;
      return api.listThreads(ids).catch(error => {
        full = true;
        throw error;
      });
    }, rows => { setRowsAsked(true); setRowsRead(true); setThreads(known => reuseRows(known, rows)); }, failure => { full = true; setRowsAsked(true); setError(message(failure)); });
    return Object.assign(() => { full = true; refresh(); }, {
      changed: (id: string) => { changed.add(id); refresh(); },
      cancel: refresh.cancel,
    });
  }, [api]);
  useEffect(() => refreshList.cancel, [refreshList]);

  useEffect(() => {
    api.appVersion().then(setVersion, () => setVersion(null));
    api.windowShell().then(setShell, () => undefined).finally(() => setShellKnown(true));
    api.defaultTrust().then(setDefaultTrust, () => setDefaultTrust("standard"));
    api.updateReady().then((ready) => { if (ready) setUpdate(ready); }, () => {});
    refreshList();
  }, [api, refreshList]);

  // Spec 70: a downloaded update says so at the sidebar's foot.
  useEffect(() => api.onUpdateReady(setUpdate), [api]);

  // Any thread's ledger can move it to another section, so the list follows every change.
  useEffect(() => api.onThreadChanged(id => {
    if (reload.current?.id === id) reload.current.load();
    refreshList.changed(id);
  }), [api, refreshList, reload]);

  // A phone sleeps and changes networks, so it reads everything again when it is back.
  useEffect(() => api.onReconnect?.(() => {
    reload.current?.load();
    refreshList();
    api.updateReady().then(setUpdate, () => undefined);
  }), [api, refreshList, reload]);

  // The see-through window needs the page behind the app to be see-through too.
  useEffect(() => {
    document.documentElement.classList.toggle("glass", shell.glass);
  }, [shell.glass]);

  const dismissCard = useCallback((card: string) => {
    if (page.kind !== "thread") return;
    setError(null);
    api.dismissCard(page.id, card).catch((failure: unknown) => setError(message(failure)));
  }, [api, page]);
  const undoSetting = useCallback((change: number) => {
    if (page.kind !== "thread") return;
    setError(null);
    api.undoSetting(page.id, change).catch((failure: unknown) => setError(message(failure)));
  }, [api, page]);
  const [picks] = useState(threadSelection);
  const selected = useRef(openId);
  selected.current = openId;
  const select = useCallback((id: string, update: () => Promise<void>) => {
    setError(null);
    void picks.select(id, update).then(() => {
      if (reload.current?.id === id) reload.current.load();
    }, failure => { if (selected.current === id) setError(message(failure)); });
  }, [picks, reload]);
  const answerCard = useCallback((card: string, answer: string) => {
    if (page.kind !== "thread") return;
    setError(null);
    picks.after(page.id, () => api.answerCard(page.id, card, answer)).then(() => {
      refreshList.changed(page.id);
      if (reload.current?.id === page.id) reload.current.load();
    }, (failure: unknown) => setError(message(failure)));
  }, [api, page, reload, refreshList, picks]);

  /** An answer to another thread than the open one. */
  const answerThread = useCallback(async (thread: string, card: string, answer: string) => {
    await api.answerCard(thread, card, answer);
    refreshList();
  }, [api, refreshList]);

  const recentFolders = recentProjects(threads);
  const origin = threads.find((row) => row.meta.id === openId)?.origin;
  const skills = useSkills(api, page.kind === "thread" ? view : null, dialog === "skills");
  const playbooks = skills.commands;
  const { navigation, rerun } = useRerun(api);
  const open = (next: Page) => {
    navigation.current++;
    setTool(null);
    setDrawer(false);
    setError(null);
    if (isSection(next)) {
      setDialog(next.kind);
      return;
    }
    setDialog(null);
    setFocusThread(null);
    if (launch.current) {
      launch.current = null;
      surface.current?.clear();
    }
    if (next.kind === "thread" && page.kind === "thread" && view) {
      selectThread(next.id);
      return;
    }
    selectThread(null);
    setView(null);
    setPage(next);
  };
  // Spec 70: a click on a notification opens its thread.
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => api.onOpenThread((id) => openRef.current({ kind: "thread", id })), [api]);

  const [thinking, setThinking] = useState(() => restore && read("harness.think.open") === "1");
  const [composed, setComposed] = useState(0);
  // The form still holds a message while its thread starts.
  const starting = useRef(0);
  const compose = (text: string) => {
    if (starting.current) return false;
    const saved = recoverNew() ?? { trust: defaultTrust, project: null, message: "", provider: null, models: {}, files: [] };
    saveNew({ ...saved, message: [saved.message, text].filter(Boolean).join("\n\n") });
    setComposed(count => count + 1);
    openRef.current({ kind: "new" });
    return true;
  };
  const showThinking = (shown: boolean) => {
    setThinking(shown);
    write("harness.think.open", shown ? "1" : "");
  };
  // From elsewhere the key brings the field into focus; there it closes the panel.
  const toggleThink = () => {
    const field = document.getElementById("think-field");
    if (field && document.activeElement !== field) field.focus();
    else showThinking(!thinking);
  };
  const thinkRef = useRef(toggleThink);
  thinkRef.current = toggleThink;
  const canThink = Boolean(api.thinkAloud);
  const think = useThinkStore({
    rows: threads, openId,
    ask: (text, context) => api.thinkAloud ? api.thinkAloud(text, context) : Promise.reject(new Error("Think aloud is unavailable.")),
    forget: async () => api.forgetThoughts?.(),
    search: async words => await api.searchThreads?.(words) ?? [],
    open: id => open({ kind: "thread", id }),
    compose,
    send: (id, text) => picks.after(id, () => api.sendMessage(id, text, [])),
    answer: (id, card, answer) => picks.after(id, () => api.answerCard(id, card, answer)).then(() => {
      refreshList.changed(id);
      if (reload.current?.id === id) reload.current.load();
    }),
  });
  const microphone = useListening(think, api.speech ?? null, [
    "Harness", ...recentFolders.map(folder => folder.split(/[\\/]/).pop() ?? ""), ...playbooks.map(skill => skill.name),
    ...threads.slice(0, 10).map(row => row.meta.title),
  ]);
  const listen = () => {
    showThinking(true);
    microphone?.toggle();
  };
  const { listed, setListed } = useShortcuts({ rows: threads, current: openId, sidebarVisible, toggleSidebar, think: canThink ? toggleThink : undefined, listen: microphone ? listen : undefined, open });

  const rowsRef = useRef(threads);
  rowsRef.current = threads;
  const act = useCallback((run: Promise<void>) =>
    run.then(
      () => refreshList(),
      (failure: unknown) => setError(message(failure)),
    ), [refreshList]);
  const hasProjects = Boolean(projects?.projects.length);
  const actions = useMemo<ThreadActions>(() => ({
    open: (id) => openRef.current({ kind: "thread", id }),
    rename: (id, title) => {
      void act(api.renameThread(id, title)).then(() => {
        if (reload.current?.id === id) reload.current.load();
      });
    },
    mark: (row, done) => void act(api.markThread(row.meta.id, done, row.lastActivity)),
    pin: (id, pinned) => void act(api.pinThread(id, pinned)),
    archive: (id) => {
      void api.archiveThread(id).then(() => {
        refreshList();
        const title = rowsRef.current.find(row => row.meta.id === id)?.meta.title;
        if (api.restoreThread && title) setArchived({ id, title });
        if (selected.current === id) openRef.current({ kind: "new" });
      }, failure => setError(message(failure)));
    },
    stop: (id) => void act(api.stopThread(id)),
    rerun: id => {
      setError(null);
      void rerun(
        id, refreshList,
        started => openRef.current({ kind: "thread", id: started }), setError,
      );
    },
    move: hasProjects && api.moveThread ? setMoving : undefined,
    openFolder: (id) => void act(api.openThreadFolder(id)),
  }), [act, api, refreshList, reload, rerun, hasProjects]);

  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  const pick = useCallback((id: string, chosen: boolean) => setAnswered((old) => new Set(chosen ? [...old, id] : [...old].filter((other) => other !== id))), []);
  const told = useMemo(() => withAnswers(threads, answered), [threads, answered]);
  const asked = waitingCount(told);
  // A question counts first. With none, a problem shows in red.
  const waiting = asked || told.filter(needsLook).length;
  const resumeThread = useCallback((id: string) => api.sendMessage(id, RESUME_MESSAGE, []).then(refreshList), [api, refreshList]);
  const grouped = useMemo(() => projects && new Map(projects.projects.map(({ id, name }) => [id, name])), [projects]);
  const sidebar = useMemo(() => (
    <Sidebar
      git={<ProjectGit api={api} rows={threads} restore={restore} onPrepare={actions.open} />}
      rows={projects ? told : NO_ROWS} current={openId} page={page.kind === "new" ? "new" : null}
      grouped={grouped}
      projects={<ProjectList projects={projects?.projects ?? []} rows={told} current={openId} onOpen={actions.open} onNew={api.createProject ? () => { setDrawer(false); setNewProject(true); } : undefined} />}
      settingsOpen={dialog !== null} version={version}
      canCompare={Boolean(api.conflicts)}
      onTool={name => { navigation.current++; setDrawer(false); setTool(name); refreshList(); }}
      onNew={() => openRef.current({ kind: "new" })} onHome={() => openRef.current({ kind: "new" })}
      onThink={canThink ? () => thinkRef.current() : undefined}
      onSettings={() => openRef.current({ kind: "settings" })}
      told={page.kind === "new" && !compact}
      actions={actions} search={api.searchThreads} update={update}
      onRestart={() => void api.restartToUpdate().catch((failure: unknown) => setError(message(failure)))}
    />
  ), [api, threads, told, projects, grouped, restore, actions, openId, page.kind, dialog, version, setDrawer, refreshList, update, navigation, canThink, compact]);
  // The window frame and the providers decide where the buttons stand, so the first thread waits for both.
  const ready = shellKnown && providers.choicesLoaded;
  const openRow = threads.find((row) => row.meta.id === openId);
  const canMove = Boolean(actions.move && openRow && !openRow.meta.member?.chat);
  const moveOpen = useMemo(() => canMove ? () => setMoving(rowsRef.current.find((row) => row.meta.id === openId) ?? null) : undefined, [canMove, openId]);
  const thread = useMemo(() => ready && ((projects && threads.length > 0) || !view?.meta.member) && page.kind === "thread" && view?.meta.id === page.id && (
    <MarkdownCache size={view.historyPageSize}>
    <ThreadResults api={api} view={view} onError={setError}>
    <ThreadPage
        focusComposer={focusThread === page.id}
        onReview={api.threadReview}
        onArtifact={api.reviewArtifact}
        onPause={api.pauseThread}
        onResume={api.resumeThread}
        onUndoBuilder={api.undoBuilder}
        projectApi={api} origin={origin}
        place={projectPlace(api, projects, view, threads, actions, answerThread)}
        key={page.id}
        view={view}
        headerInset={shell.customFrame}
        error={error}
        choice={choices.find((known) => known.provider === view.meta.provider) ?? null}
        onChoice={picked => select(page.id, () => api.changeChoice(page.id, picked))}
        onSend={(text, attachments, other, at) => {
          setError(null);
          const sent = picks.after(page.id, () => at !== undefined && api.sendLater ? api.sendLater(page.id, text, attachments, at) : other ? api.sendMessage(page.id, text, attachments, true) : api.sendMessage(page.id, text, attachments));
          return sent.then(() => true, (failure: unknown) => {
            if (selected.current === page.id) setError(message(failure));
            return false;
          });
        }}
        onAttach={api.saveAttachment}
        media={media}
        onStop={() => api.stopTurn(page.id)}
        onSteer={() => void picks.after(page.id, () => api.steerTurn(page.id)).catch((failure: unknown) => setError(message(failure)))}
        onUnqueue={(index) => api.unqueueMessage(page.id, index, view.queueRevision)}
        onAnswer={answerCard}
        agents={choices}
        playbooks={playbooks}
        onRerun={() => actions.rerun(page.id)}
        onMove={moveOpen}
        row={openRow?.meta.member?.chat ? undefined : openRow} actions={actions}
        onSwitchAgent={(provider, model) => select(page.id, () =>
          model ? api.switchMainAgent(page.id, provider, model) : api.switchMainAgent(page.id, provider))}
        onDismiss={dismissCard}
        onStopWorker={(worker) => {
          setError(null);
          api.stopWorker(page.id, worker).catch((failure: unknown) => setError(message(failure)));
        }}
        onMessageWorker={(worker, text) => {
          setError(null);
          api.messageWorker(page.id, worker, text).catch((failure: unknown) => setError(message(failure)));
        }}
        onRestartWorker={(worker, model) => {
          setError(null);
          api.restartWorker(page.id, worker, model).catch((failure: unknown) => setError(message(failure)));
        }}
        onCompact={() => {
          setError(null);
          api.compactThread(page.id).catch((failure: unknown) => setError(message(failure)));
        }}
        onUndoSetting={undoSetting}
      />
    </ThreadResults>
    </MarkdownCache>
  ), [openRow, ready, page, view, origin, projects, threads, api, picks, select, focusThread, shell.customFrame, error, choices, media, answerCard, playbooks, actions, dismissCard, undoSetting, answerThread, moveOpen]);
  return (
    <div
      className={cn(
        "relative h-full overflow-hidden text-foreground",
        // Glass: a tint over the blurred desktop. Without it, the same tone, solid.
        shell.glass ? "bg-stone-50/78 dark:bg-stone-950/80" : "bg-stone-50 dark:bg-stone-950",
      )}
      data-glass={shell.glass}
      onClickCapture={(event) => {
        if (!api.openWebLink || !(event.target instanceof Element)) return;
        const link = event.target.closest<HTMLAnchorElement>('a[target="_blank"][href]');
        if (!link || !/^https?:\/\//i.test(link.getAttribute("href") ?? "")) return;
        event.preventDefault();
        void api.openWebLink(link.href).catch((failure: unknown) => setError(message(failure)));
      }}
    >
      <SoftLight />
      <div className="relative flex h-full" onKeyDown={(e) => {
        if (e.key === "Escape" && compact && drawer) {
          e.preventDefault();
          setDrawer(false);
        }
      }}>
        {compact && drawer && <button aria-label="Dismiss navigation" tabIndex={-1} className="absolute inset-0 z-30 bg-black/35" onClick={toggleSidebar} />}
        <div id="thread-sidebar" className={cn("min-h-0 shrink-0 flex-col border-r border-black/[0.06] dark:border-white/[0.06]", sidebarVisible ? "flex" : "hidden", compact ? "w-[min(24rem,88vw)] absolute inset-y-0 left-0 z-40 bg-background shadow-xl" : "w-72 bg-teal-950/[0.025] dark:bg-white/[0.025]")}>
          <ErrorBoundary name="The thread list" report={api.reportUiError}>{sidebar}</ErrorBoundary>
        </div>
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" inert={compact && drawer}>
          <button type="button" className="absolute left-2 top-2 z-20 grid size-8 pointer-coarse:top-1 pointer-coarse:left-1 pointer-coarse:size-10 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/5 hover:text-foreground" aria-label={sidebarVisible ? "Hide threads" : waiting ? `Show threads, ${waiting} ${waiting === 1 ? "needs" : "need"} you` : "Show threads"} aria-expanded={sidebarVisible} aria-controls="thread-sidebar" title="Toggle threads (Ctrl+B)" onClick={toggleSidebar}>
            {compact ? <IconMenu2 className="size-4.5" /> : <IconLayoutSidebar className="size-4.5" />}
            {!sidebarVisible && waiting > 0 && <span aria-hidden className={`absolute top-0.5 right-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[0.625rem] font-semibold tabular-nums ${asked ? "bg-amber-500 text-black" : "bg-red-600 text-white"}`}>{waiting}</span>}
          </button>
          {shell.customFrame && <WindowControls className="absolute top-0 right-0 z-20" />}
          {page.kind !== "thread" && <div className="h-12 shrink-0" data-tauri-drag-region />}
          <HealthNotice api={api} />
      <div className="flex min-h-0 flex-1">
      <main
        className={cn("flex min-h-0 min-w-0 flex-1 flex-col", page.kind === "thread" ? "overflow-hidden" : "overflow-y-auto")}
        inert={pendingId !== null && page.kind !== "new"}
        aria-busy={pendingId !== null}
      >
        {page.kind === "thread" && skills.items.some(s => s.draft) &&
          <button className="absolute top-13 right-3 z-10 rounded-full border bg-popover px-3 py-1 text-xs text-primary shadow-lg hover:underline" onClick={() => setDialog("skills")}>Review pending skill proposals</button>}
        {page.kind === "new" && rowsAsked && (
          <LaunchSurface ref={surface}
            send={(id, text, alternate) => api.sendMessage(id, text, [], alternate)}
            failed={failure => setError(message(failure))}>
            <Attention statuses={["waiting", "stuck", "idle"]} hold={writing} onAnswer={answerThread} onPick={pick} onResume={resumeThread} rows={threads} projects={grouped} onOpen={actions.open} className="pt-2 sm:px-8 sm:pt-[3vh]" />
            <NewThreadPage key={composed} first={rowsRead && threads.length === 0} under={threads.some(needsLook)} usage={api} skills={playbooks} onScope={skills.scope}
              docked={compact && threads.length > 0} restore={restore} onWriting={setWriting}
              mediaSrc={api.mediaSrc}
              choices={choices} choicesError={providers.choicesError} choicesLoaded={providers.choicesLoaded}
              projectChoices={api.mainAgents} prepareCheckout={api.prepareCheckout}
              recentFolders={recentFolders}
              chooseProject={api.chooseProject}
              listFolders={api.listFolders}
              defaultTrust={defaultTrust}
              error={error}
              onOpenProviders={() => open({ kind: "providers" })}
              saveAttachment={api.saveAttachment}
              onStart={(provider, project, text, choice, attachments, at) => {
                if (launch.current || !surface.current) return;
                navigation.current++;
                const request: Launch & { id?: string } = surface.current.begin(text, attachments);
                launch.current = request;
                if (error) setError(null);
                const original = read("harness.new.draft");
                const start = attachments.length || at !== undefined
                  ? api.startThread(provider, project, text, choice, attachments, ...(at === undefined ? [] : [at]))
                  : api.startThread(provider, project, text, choice);
                starting.current++;
                void start.then(
                  (id) => {
                    if (restore) clearNew(original);
                    request.id = id;
                    request.attach(id);
                    refreshList();
                    if (launch.current === request) setPendingId(id);
                  },
                  (failure: unknown) => {
                    if (launch.current !== request) return request.recover();
                    launch.current = null;
                    surface.current?.clear(true);
                    setError(message(failure));
                  },
                ).finally(() => { starting.current--; });
              }}
            />
          </LaunchSurface>
        )}
        {page.kind === "new" && compact && projects && threads.length > 0 && <ProjectCards projects={projects.projects} rows={threads} onOpen={actions.open} onNew={api.createProject && (() => setNewProject(true))} />}
        {page.kind === "new" && compact && <Attention statuses={["running"]} rows={threads.filter(({ meta }) => !(meta.member && grouped?.has(meta.member.project)))} onOpen={actions.open} className="pb-8" />}
        <ErrorBoundary resetKey={openId} name="This thread" report={api.reportUiError}>{thread}</ErrorBoundary>
      </main>
      {thinking && canThink && <ThinkAloud store={think} microphone={microphone} rows={threads} compact={compact} inset={shell.customFrame && page.kind === "thread"} onClose={() => showThinking(false)} />}
      </div>
        </div>
      </div>
      {tool && (
        <ThreadTools
          tool={tool}
          scan={api.conflicts}
          rows={threads}
          onAnswer={answerThread}
          onClose={() => setTool(null)}
          onOpen={(id) => open({ kind: "thread", id })}
        />
      )}
      {moving && api.moveThread && (
        <MoveThread row={moving} projects={projects?.projects ?? []} move={(project) => api.moveThread?.(moving.meta.id, project).then(refreshList) ?? Promise.resolve()} onClose={() => setMoving(null)} />
      )}
      {newProject && api.createProject && (
        <NewProject choices={choices} defaultTrust={defaultTrust} create={api.createProject} addRepository={api.addProjectRepository} folders={recentFolders} onClose={() => setNewProject(false)}
          onCreated={({ chat }) => {
            setNewProject(false);
            refreshProjects();
            refreshList();
            open({ kind: "thread", id: chat });
            setFocusThread(chat);
          }} />
      )}
      <ArchivedNotice thread={archived} onClose={() => setArchived(null)} onUndo={(id) => {
        setArchived(null);
        if (api.restoreThread) void act(api.restoreThread(id));
      }} />
      <ShortcutList open={listed} onOpenChange={setListed} />
      <AppSettings onShortcuts={() => { setDialog(null); setListed(true); }} api={api} section={dialog} providers={providers} skills={skills} version={version}
        update={update} setUpdate={setUpdate} error={error} setError={setError} onThreads={refreshList}
        recentFolders={recentFolders} onOpenThread={actions.open}
        onSection={(section) => open({ kind: section })} onClose={() => setDialog(null)} />
    </div>
  );
}
