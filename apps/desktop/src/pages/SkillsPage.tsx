import { useAddons } from "@/addons/useAddons";
import { SkillExample } from "./SkillExample";
import { message } from "@/lib/utils";
import { IconBooks, IconBrandGithub, IconCheck, IconPlus, IconSearch, IconSparkles } from "@tabler/icons-react";
import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { Page, Panel, ErrorText, selectClass } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { SkillInfo } from "../contracts/SkillInfo";
import type { SkillChange } from "../contracts/SkillChange";
import type { ThreadView } from "../contracts/ThreadView";
import type { Api } from "../api";
import { SAVE, type SkillCommand } from "@/lib/skills";


export function useSkills(api: Api, view: ThreadView | null, visible: boolean) {
  const [draft, setDraft] = useState({ project: null as string | null, provider: "", ready: false });
  const scope = useCallback((project: string | null, provider: string) => setDraft({ project, provider, ready: true }), []);
  const { project, provider } = view?.meta ?? draft;
  // An add-on brings its own skill.
  const { on } = useAddons();
  const [items, setItems] = useState<SkillInfo[]>([]);
  const [error, setError] = useState("");
  const [source, setSource] = useState<{ project: string | null; provider: string }>();
  const loaded = Boolean(view || draft.ready) && source?.project === project && source.provider === provider;
  const request = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++request.current;
    try {
      const result = await api.skills(project, provider);
      if (id === request.current) {
        setItems(result);
        setSource({ project, provider });
        setError("");
      }
    } catch (reason) {
      if (id === request.current) {
        setItems([]);
        setError(message(reason));
      }
    }
  }, [api, project, provider]);
  useEffect(() => {
    if (visible || !view?.turnRunning) void refresh();
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a counter, not an element: the newest value is the one to pass
      ++request.current;
    };
  }, [refresh, visible, view?.turnRunning, on]);
  const commands = useMemo((): SkillCommand[] => {
    const active = items.filter((item) => item.enabled);
    return [
      ...active.map(({ id, name, description }) => active.some((other) => other.id !== id && other.name === name)
        ? { name: id, skill: name, description } : { name, description }),
      { name: SAVE, description: "Name a skill for the main agent to create and activate" },
    ];
  }, [items]);
  return {
    items,
    loaded,
    commands,
    error,
    refresh,
    scope,
    project,
    provider,
    read: (id: string, version: number | null = null) => api.readSkill(project, provider, id, version),
    change: async (change: SkillChange) => {
      await api.changeSkill(change);
      await refresh();
    },
  };
}

type Library = ReturnType<typeof useSkills>;
const template = "---\nname: my-skill\ndescription: When to use this skill\n---\n\n";
type Edit = { skill?: SkillInfo; text: string; version: number };

export function SkillsPage({ library, onRun }: { library: Library; onRun(text: string): Promise<void> }) {
  const [filter, setFilter] = useState("");
  const [edit, setEdit] = useState<Edit | null>(null);
  const [install, setInstall] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const items = library.loaded ? library.items : [];
  const filtered = items.filter((s) => [s.name, s.description, s.source].join(" ").toLowerCase().includes(filter.toLowerCase()));
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setProblem("");
    setNotice("");
    try {
      await action();
    } catch (error) {
      setProblem(message(error));
    } finally {
      setBusy(false);
    }
  };
  const change = (request: SkillChange, success: string) =>
    perform(async () => {
      await library.change(request);
      setEdit(null);
      setInstall(false);
      setNotice(success);
      setFilter("");
    });
  const open = (skill: SkillInfo, version = skill.versions) =>
    perform(async () => {
      const text = await library.read(skill.id, version || null);
      setEdit({ skill, version, text });
      setInstall(false);
    });
  const current = edit?.skill;
  const old = !!current && current.versions !== edit?.version;
  const readonly = !!current && (old || current.versions === 0 || current.github !== null);
  const cancel = () => {
    setEdit(null);
    setInstall(false);
    setProblem("");
    setNotice("");
  };
  return (
    <Page
      title="Skills"
      description="Instructions that agents use when they fit. Type / in a chat to choose one yourself."
    >
      {library.error && <ErrorText>{library.error}</ErrorText>}
      {problem && <ErrorText>{problem}</ErrorText>}
      {notice && (
        <p role="status" className="flex items-center gap-2 text-sm text-primary">
          <IconCheck size={16} />
          {notice}
        </p>
      )}
      {install ? (
        <Panel className="gap-3">
          <h3 className="font-heading font-medium">Install from GitHub</h3>
          <p className="text-sm text-muted-foreground">
            Choose a trusted public repository. All skills in the selected folder will be available across providers. Squad
            never runs install scripts.
          </p>
          <form
            className="grid gap-3 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const repository = String(data.get("repository"))
                .trim()
                .replace(/^https?:\/\/github\.com\//, "")
                .replace(/\/$/, "")
                .replace(/\.git$/, "");
              void change(
                {
                  action: "install",
                  repository,
                  folder: String(data.get("folder")).trim(),
                  branch: String(data.get("branch")).trim(),
                },
                "Skills installed.",
              );
            }}
          >
            <label>
              Repository
              <Input required name="repository" placeholder="owner/repository" />
            </label>
            <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
              <label>
                Branch or tag
                <Input required name="branch" defaultValue="main" />
              </label>
              <label>
                Folder (optional)
                <Input name="folder" placeholder="skills or plugins/my-plugin" />
              </label>
            </div>
            <div className="flex gap-2">
              <Button disabled={busy} type="submit">
                {busy ? "Installing…" : "Install"}
              </Button>
              <Button disabled={busy} type="button" variant="outline" onClick={cancel}>
                Cancel
              </Button>
            </div>
          </form>
        </Panel>
      ) : edit ? (
        <Panel className="gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-heading font-medium">{current ? "/" + current.name : "New Squad skill"}</h3>
            {current && current.versions > 1 && (
              <select
                className={selectClass + " max-w-48"}
                aria-label="Skill version"
                disabled={busy}
                value={edit.version}
                onChange={(event) => void open(current, Number(event.target.value))}
              >
                {Array.from({ length: current.versions }, (_, i) => current.versions - i).map((n) => (
                  <option key={n} value={n}>
                    Version {n}
                    {n === current.versions ? " · Current" : ""}
                  </option>
                ))}
              </select>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {current?.draft
              ? "Review this proposal before sharing it with all providers. Activation replaces the current version of this skill."
              : old
                ? "Restore this version as a new revision."
                : readonly
                  ? "Managed by its source. Copy it under a new name to customize it."
                  : "Every provider can use it. Keep passwords and keys out of it."}
          </p>
          <Textarea
            aria-label="SKILL.md"
            spellCheck={false}
            readOnly={readonly}
            className="h-[min(42vh,24rem)] min-h-44 field-sizing-fixed resize-y font-mono text-xs leading-relaxed md:text-sm"
            value={edit.text}
            onChange={(e) => setEdit({ ...edit, text: e.target.value })}
          />
          <div className="flex flex-wrap gap-2">
            {current?.draft ? (
              <>
                <Button
                  disabled={busy}
                  onClick={() => void change({ action: "publish", name: current.name, markdown: edit.text }, "Skill activated.")}
                >
                  Activate for all providers
                </Button>
                <Button
                  disabled={busy}
                  variant="outline"
                  onClick={() => void change({ action: "discard", name: current.name }, "Draft discarded.")}
                >
                  Discard draft
                </Button>
              </>
            ) : old && current ? (
              <Button
                disabled={busy}
                onClick={() => void change({ action: "restore", name: current.name, version: edit.version }, "Version restored.")}
              >
                Restore version {edit.version}
              </Button>
            ) : readonly ? (
              <Button onClick={() => setEdit({ version: 0, text: edit.text.replace(/^name:.*$/m, "name: my-" + current?.name) })}>
                Make a copy
              </Button>
            ) : (
              <Button
                disabled={busy}
                onClick={() =>
                  void change(
                    {
                      action: "save",
                      name: current?.name ?? edit.text.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? "",
                      markdown: edit.text,
                    },
                    "Skill saved and enabled.",
                  )
                }
              >
                Save
              </Button>
            )}
            <Button variant="outline" disabled={busy} onClick={cancel}>
              Cancel
            </Button>
          </div>
        </Panel>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-36 flex-1 max-sm:basis-full">
              <IconSearch className="absolute inset-y-0 left-3 my-auto size-4 text-muted-foreground" />
              <Input
                className="pl-9"
                aria-label="Search skills"
                placeholder="Search skills"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                cancel();
                setInstall(true);
              }}
            >
              <IconBrandGithub />
              Install from GitHub
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                cancel();
                setEdit({ version: 0, text: template });
              }}
            >
              <IconPlus />
              New skill
            </Button>
          </div>
          {(["Drafts", "Shared", "Folder & provider"] as const).map((group) => {
            const isGlobal = (s: SkillInfo) => s.versions > 0 || s.source === "Local";
            const rows = filtered.filter((s) =>
              s.draft ? group === "Drafts" : isGlobal(s) ? group === "Shared" : group === "Folder & provider",
            );
            if (!rows.length) return null;
            return (
              <section key={group} aria-label={group}>
                <div className="my-2 flex items-center justify-between text-xs text-muted-foreground">
                  <h3 className="font-medium">
                    {group === "Shared" ? "For every agent" : group} · {rows.length}
                  </h3>
                </div>
                <Panel className="gap-0 divide-y divide-black/[0.05] dark:divide-white/[0.05] py-0">
                  {rows.map((skill) => (
                    <div key={skill.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
                      <span className="row-span-2 grid size-9 max-sm:hidden shrink-0 place-items-center self-start rounded-xl bg-primary/10 text-primary">
                        {skill.name === "present" ? <IconSparkles size={19} /> : <IconBooks size={19} />}
                      </span>
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 wrap-anywhere">
                        <span className="font-mono text-sm font-medium">/{skill.name}</span>
                        <span className="rounded-md bg-foreground/[0.07] px-1.5 py-0.5 text-xs text-muted-foreground">
                          {skill.source}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 sm:col-start-3 sm:row-span-2 sm:row-start-1">
                        {skill.github && (
                          <Button
                            disabled={busy}
                            variant="outline"
                            size="xs"
                            onClick={() => void change({ action: "install", ...skill.github! }, "Package refreshed.")}
                          >
                            Update
                          </Button>
                        )}
                        <Button size="xs" variant="outline" disabled={busy} onClick={() => void open(skill)}>
                          {skill.draft ? "Review" : skill.versions && !skill.github ? "Edit" : "View"}
                        </Button>
                        {!skill.draft && (
                          <Switch checked={skill.enabled} disabled={busy} aria-label={"Enable " + skill.name}
                            onChange={(enabled) =>
                              void change({ action: "enable", id: skill.id, enabled }, enabled ? "Enabled in Squad." : "Disabled in Squad.")
                            } />
                        )}
                      </div>
                      <div className="min-w-0 wrap-anywhere max-sm:col-span-2 sm:col-start-2">
                        <p className="text-sm text-muted-foreground">{skill.description}</p>
                        {skill.enabled && !skill.draft && <SkillExample key={JSON.stringify([library.provider, library.project, skill.id])}
                          skill={skill} provider={library.provider} project={library.project} busy={busy}
                          command={library.commands.some(command => command.skill === skill.name) ? skill.id : skill.name}
                          onRun={text => void perform(() => onRun(text))} />}
                        {skill.github && (
                          <p className="mt-1 font-mono text-xs">
                            {skill.github.repository} · {skill.github.branch} · {skill.github.commit.slice(0, 8)}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </Panel>
              </section>
            );
          })}
          {!filtered.length && library.loaded && <p className="text-sm text-muted-foreground">No matching skills.</p>}
        </>
      )}
    </Page>
  );
}
