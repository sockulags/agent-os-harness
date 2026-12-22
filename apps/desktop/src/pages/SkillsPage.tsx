import { IconBooks, IconBrandGithub, IconCheck, IconPlus, IconSearch, IconSparkles } from "@tabler/icons-react";
import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { Page, Panel, ErrorText, selectClass } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { SkillInfo } from "../contracts/SkillInfo";
import type { SkillChange } from "../contracts/SkillChange";
import type { ThreadView } from "../contracts/ThreadView";
import type { Api } from "../api";
import { SAVE, type SkillCommand } from "@/lib/skills";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function useSkills(api: Api, view: ThreadView | null, visible: boolean) {
  const [draft, setDraft] = useState({ project: null as string | null, provider: "" });
  const scope = useCallback((project: string | null, provider: string) => setDraft({ project, provider }), []);
  const { project, provider } = view?.meta ?? draft;
  const [items, setItems] = useState<SkillInfo[]>([]);
  const [error, setError] = useState("");
  const request = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++request.current;
    try {
      const result = await api.skills(project, provider);
      if (id === request.current) {
        setItems(result);
        setError("");
      }
    } catch (reason) {
      if (id === request.current) {
        setItems([]);
        setError(errorText(reason));
      }
    }
  }, [api, project, provider]);
  useEffect(() => {
    if (visible || !view?.turnRunning) void refresh();
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a counter, not an element: the newest value is the one to pass
      ++request.current;
    };
  }, [refresh, visible, view?.turnRunning]);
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

export function SkillsPage({ library }: { library: Library }) {
  const [filter, setFilter] = useState("");
  const [edit, setEdit] = useState<Edit | null>(null);
  const [install, setInstall] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const { items, provider, project } = library;
  const filtered = items.filter((s) => [s.name, s.description, s.source].join(" ").toLowerCase().includes(filter.toLowerCase()));
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setProblem("");
    setNotice("");
    try {
      await action();
    } catch (error) {
      setProblem(errorText(error));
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
      description="Give agents reusable instructions. They see a short description and can read the full skill when it fits your request."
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
            Choose a trusted public repository. All skills in the selected folder will be available across providers. Harness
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
            <h3 className="font-heading font-medium">{current ? "/" + current.name : "New Harness skill"}</h3>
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
                  : "Save as SKILL.md instructions for every provider. Keep secrets out of skills."}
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
                Save and enable
              </Button>
            )}
            <Button variant="outline" disabled={busy} onClick={cancel}>
              Back to skills
            </Button>
          </div>
        </Panel>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-36 flex-1">
              <IconSearch className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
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
          {(["Drafts", "Shared", "Project & provider"] as const).map((group) => {
            const isGlobal = (s: SkillInfo) => s.versions > 0 || s.source === "Local";
            const rows = filtered.filter((s) =>
              s.draft ? group === "Drafts" : isGlobal(s) ? group === "Shared" : group === "Project & provider",
            );
            if (!rows.length) return null;
            return (
              <section key={group} aria-label={group}>
                <div className="my-2 flex items-center justify-between text-xs text-muted-foreground">
                  <h3 className="font-medium">
                    {group} · {rows.length}
                  </h3>
                  {group === "Shared" && <span>All providers</span>}
                </div>
                <Panel className="gap-0 divide-y py-0">
                  {rows.map((skill) => (
                    <div key={skill.id} className="flex flex-wrap items-center gap-3 py-4">
                      <div className="flex min-w-40 flex-1 items-start gap-3 max-sm:basis-full">
                        <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                          {skill.name === "present" ? <IconSparkles size={19} /> : <IconBooks size={19} />}
                        </span>
                        <div className="min-w-0 wrap-anywhere">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-medium">/{skill.name}</span>
                            <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                              {skill.source}
                            </span>
                          </div>
                          <p className="mt-1 text-sm text-muted-foreground">{skill.description}</p>
                          {skill.github && (
                            <p className="mt-1 font-mono text-xs">
                              {skill.github.repository} · {skill.github.branch} · {skill.github.commit.slice(0, 8)}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {skill.github && (
                          <Button
                            disabled={busy}
                            variant="outline"
                            size="sm"
                            onClick={() => void change({ action: "install", ...skill.github! }, "Package refreshed.")}
                          >
                            Update
                          </Button>
                        )}
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void open(skill)}>
                          {skill.draft ? "Review" : skill.versions && !skill.github ? "Edit" : "View"}
                        </Button>
                        {!skill.draft && (
                          <button
                            type="button"
                            disabled={busy}
                            role="switch"
                            aria-label={"Enable " + skill.name}
                            aria-checked={skill.enabled}
                            onClick={() =>
                              void change(
                                { action: "enable", id: skill.id, enabled: !skill.enabled },
                                skill.enabled ? "Disabled in Harness." : "Enabled in Harness.",
                              )
                            }
                            className="w-9 shrink-0 rounded-full bg-foreground/25 p-0.5 transition-colors aria-checked:bg-primary"
                          >
                            <span
                              className={
                                "block size-4 rounded-full bg-white shadow transition-transform " +
                                (skill.enabled ? "translate-x-4" : "")
                              }
                            />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </Panel>
              </section>
            );
          })}
          {!filtered.length && <p className="text-sm text-muted-foreground">No matching skills.</p>}
          <div className="space-y-2 pt-2 text-sm text-muted-foreground">
            <p>
              Type <code>/</code> in a chat to choose a skill. Ask the main agent to draft one for review, or use{" "}
              <code>/save-skill name instructions</code> to activate a named skill immediately.
            </p>
            <p>
              Showing skills for {provider || "the selected provider"}
              {project ? " in " + project : ""}. Project skills live in <code>.harness/skills</code> or{" "}
              <code>.agents/skills</code>. Provider tools can also load their own skills independently.
            </p>
          </div>
        </>
      )}
    </Page>
  );
}
