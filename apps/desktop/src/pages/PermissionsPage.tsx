import { useState } from "react";
import { IconBrandGithub, IconCloudUpload, IconDatabase, IconGitBranch, IconLock, IconRestore } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { ErrorText, Page, Panel } from "@/components/page";
import { cn } from "@/lib/utils";
import type { CommandAccess } from "../contracts/CommandAccess";
import type { CommandCategory } from "../contracts/CommandCategory";
import type { CommandPermission } from "../contracts/CommandPermission";

const categories = {
  githubIssues: ["GitHub issues", "Create, comment, change labels, edit, close or reopen."],
  pullRequests: ["Pull requests", "Create, edit, comment, review, close or reopen."],
  workflows: ["GitHub Actions", "Start a workflow with gh workflow run."],
  gitPush: ["Push", "Push commits without forcing a remote update."],
  forcePush: ["Force push", "Rewrite remote history, including force-with-lease and mirror pushes."],
  merge: ["Merge", "Merge branches with Git or pull requests with gh pr merge."],
  publish: ["Publish", "Publish packages or create, edit and upload GitHub releases."],
  deploy: ["Deploy", "Run deployment scripts or change infrastructure and clusters."],
  delete: ["Destructive deletes", "Remove directory trees or delete GitHub issues and releases."],
  database: ["Database changes", "Drop or truncate tables, databases and schemas, or delete rows."],
  network: ["API writes", "Send data with gh api, curl, wget or PowerShell web commands."],
  messages: ["Email", "Send email with command-line mail tools or PowerShell."],
} satisfies Record<CommandCategory, [string, string]>;

const groups = [
  { title: "GitHub", icon: IconBrandGithub, keys: ["githubIssues", "pullRequests", "workflows"] },
  { title: "Git", icon: IconGitBranch, keys: ["gitPush", "forcePush", "merge"] },
  { title: "Delivery", icon: IconCloudUpload, keys: ["publish", "deploy"] },
  { title: "Data and communication", icon: IconDatabase, keys: ["delete", "database", "network", "messages"] },
] as const;

const choices = [
  { value: "allow", title: "Allow", active: "bg-teal-700 text-white dark:bg-teal-300 dark:text-teal-950" },
  { value: "ask", title: "Ask", active: "bg-background text-foreground ring-1 ring-border" },
  { value: "deny", title: "Deny", active: "bg-red-700 text-white dark:bg-red-300 dark:text-red-950" },
] as const;

type Props = {
  rows: CommandAccess[];
  error: string | null;
  onChange(key: string, value: string, reason: string): Promise<void>;
};

export function PermissionsPage({ rows, error, onChange }: Props) {
  const [saving, setSaving] = useState<CommandCategory | null>(null);
  const [failure, setFailure] = useState<{ category: CommandCategory; message: string } | null>(null);
  const [notice, setNotice] = useState("");
  const byCategory = new Map(rows.map((row) => [row.category, row]));

  async function save(category: CommandCategory, value: CommandPermission | null) {
    if (saving) return;
    const label = categories[category][0];
    setSaving(category);
    setFailure(null);
    setNotice("");
    try {
      await onChange(`gate.permissions.${category}`, value ?? "null", `${label} · ${value ?? "restore default"}`);
      setNotice(`${label} saved. Applies from the next turn.`);
    } catch (reason) {
      setFailure({ category, message: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      setSaving(null);
    }
  }

  return (
    <Page title="Permissions" description="Choose how Auto handles shell commands across projects. Changes save immediately and apply from the next turn.">
      <p className="text-sm text-muted-foreground">
        <strong className="font-medium text-foreground">Deny</strong> always blocks a matching command.
        {" "}<strong className="font-medium text-foreground">Ask me</strong> asks before every command, change and outside tool.
        {" "}<strong className="font-medium text-foreground">Full</strong> skips confirmations.
      </p>
      {error && <ErrorText>{error}</ErrorText>}
      <span className="sr-only" role="status">{saving ? "Saving…" : notice}</span>
      {groups.map(({ title, icon: Icon, keys }) => (
        <section key={title} aria-label={title} className="@container">
          <h3 className="mb-2 mt-1 flex items-center gap-2 text-sm font-medium">
            <Icon className="size-4 text-muted-foreground" aria-hidden />{title}
          </h3>
          <Panel className="gap-0 divide-y py-0">
            {keys.map((category) => {
              const row = byCategory.get(category);
              if (!row) return null;
              const [label, detail] = categories[category];
              const selected = row.selected ?? row.inherited;
              const busy = saving === category;
              return (
                <div key={category} className="py-3" aria-busy={busy}>
                  <div className="flex flex-col gap-2 @min-[34rem]:flex-row @min-[34rem]:items-center @min-[34rem]:gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {label}
                        {row.locked && <IconLock aria-label="Locked" className="size-3.5 text-muted-foreground" />}
                        {busy && <span className="text-xs text-muted-foreground">Saving…</span>}
                      </div>
                      <p id={`detail-${category}`} className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                        {detail}{!selected && " Custom rules vary by command."}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <div role="radiogroup" aria-label={label} aria-describedby={`detail-${category}`}
                        className="grid grow grid-cols-3 rounded-xl bg-foreground/5 p-1 @min-[34rem]:w-52">
                        {choices.map(({ value, title, active }) => (
                          <label key={value} className="relative">
                            <input type="radio" name={category} checked={selected === value} value={value}
                              disabled={row.locked} aria-disabled={!!saving || row.locked}
                              className="peer sr-only" onChange={() => void save(category, value)} />
                            <span className={cn("block cursor-pointer rounded-lg px-2 py-1.5 text-center text-xs font-medium transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:cursor-default peer-disabled:opacity-60",
                              selected === value ? [active, "shadow-sm"] : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground")}>
                              {title}
                            </span>
                          </label>
                        ))}
                      </div>
                      <div className="w-7">
                        {row.selected && !row.locked && (
                          <Button variant="ghost" size="icon-sm" title="Restore default" aria-label={`Restore default for ${label}`}
                            disabled={!!saving} onClick={() => void save(category, null)}><IconRestore /></Button>
                        )}
                      </div>
                    </div>
                  </div>
                  {failure?.category === category && <ErrorText className="mt-2">{failure.message}</ErrorText>}
                </div>
              );
            })}
          </Panel>
        </section>
      ))}
      <p className="text-sm text-muted-foreground">
        Harness checks commands it receives. When several rules match, Deny takes priority, then Ask.
        Custom confirmation patterns can still prompt in Auto. Provider and worker restrictions still apply.
      </p>
    </Page>
  );
}
