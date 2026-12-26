import { useState, type ReactNode } from "react";
import { IconBrandGithub, IconCloudUpload, IconDatabase, IconGitBranch, IconLock, IconRestore } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { ErrorText, Page, Panel } from "@/components/page";
import { cn, message } from "@/lib/utils";
import { categories } from "./commandCategories";
import type { CommandAccess } from "../contracts/CommandAccess";
import type { CommandCategory } from "../contracts/CommandCategory";
import type { CommandPermission } from "../contracts/CommandPermission";

const groups = [
  { title: "GitHub", icon: IconBrandGithub, keys: ["githubIssues", "pullRequests", "workflows"] },
  { title: "Git", icon: IconGitBranch, keys: ["gitPush", "forcePush", "merge"] },
  { title: "Delivery", icon: IconCloudUpload, keys: ["publish", "deploy"] },
  { title: "Data and communication", icon: IconDatabase, keys: ["delete", "database", "network", "messages"] },
] as const;

const choices = [
  { value: "allow", title: "Allow", active: "bg-background text-foreground dark:bg-white/15" },
  { value: "ask", title: "Ask", active: "bg-background text-foreground dark:bg-white/15" },
  { value: "deny", title: "Refuse", active: "bg-background text-red-700 dark:bg-white/15 dark:text-red-300" },
] as const;

type Props = {
  rows: CommandAccess[];
  error: string | null;
  /** The user's own patterns, after the ready-made choices. */
  own?: ReactNode;
  onChange(key: string, value: string, reason: string): Promise<void>;
};

export function PermissionsPage({ rows, error, own, onChange }: Props) {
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
      setFailure({ category, message: message(reason) });
    } finally {
      setSaving(null);
    }
  }

  return (
    <Page title="Permissions" description="Used when a thread is set to Auto. Refuse always applies.">
      {error && <ErrorText>{error}</ErrorText>}
      <span className="sr-only" role="status">{saving ? "Saving…" : notice}</span>
      {groups.map(({ title, icon: Icon, keys }) => (
        <section key={title} aria-label={title} className="@container">
          <h3 className="mb-2 mt-1 flex items-center gap-2 text-sm font-medium">
            <Icon className="size-4 text-muted-foreground" aria-hidden />{title}
          </h3>
          <Panel className="gap-0 divide-y divide-black/[0.05] dark:divide-white/[0.05] py-0">
            {keys.map((category) => {
              const row = byCategory.get(category);
              if (!row) return null;
              const [label, detail] = categories[category];
              const selected = row.selected ?? row.inherited;
              const busy = saving === category;
              return (
                <div key={category} className="py-2.5" aria-busy={busy}>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
                    <div className={cn("flex flex-wrap items-center gap-x-2 text-sm leading-5 font-medium", (detail || !selected) ? "@min-[34rem]:self-end" : "@min-[34rem]:row-span-2")}>
                      {label}
                      {row.locked && <IconLock aria-label="Locked" className="size-3.5 text-muted-foreground" />}
                      {row.selected && !row.locked && (
                        <Button variant="ghost" size="icon-xs" className="text-muted-foreground" title="Restore default" aria-label={`Restore default for ${label}`}
                          disabled={!!saving} onClick={() => void save(category, null)}><IconRestore /></Button>
                      )}
                      {busy && <span className="text-xs text-muted-foreground">Saving…</span>}
                    </div>
                    <div className="@min-[34rem]:row-span-2">
                      <div role="radiogroup" aria-label={label} aria-describedby={detail || !selected ? `detail-${category}` : undefined}
                        className="grid w-44 grid-cols-3 rounded-xl bg-foreground/5 p-0.5 @min-[34rem]:w-52">
                        {choices.map(({ value, title, active }) => (
                          <label key={value} className="relative">
                            <input type="radio" name={category} checked={selected === value} value={value}
                              disabled={row.locked} aria-disabled={!!saving || row.locked}
                              className="peer sr-only" onChange={() => void save(category, value)} />
                            <span className={cn("block cursor-pointer rounded-[10px] px-1 py-1.5 pointer-coarse:py-2.5 text-center text-xs font-medium transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:cursor-default peer-disabled:opacity-60",
                              selected === value ? [active, "shadow-sm"] : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground")}>
                              {title}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                    {(detail || !selected) && <p id={`detail-${category}`} className="text-xs text-muted-foreground @min-[34rem]:self-start @max-[34rem]:col-span-2">
                      {[detail, !selected && "Your own rules decide by command."].filter(Boolean).join(" ")}
                    </p>}
                  </div>
                  {failure?.category === category && <ErrorText className="mt-2">{failure.message}</ErrorText>}
                </div>
              );
            })}
          </Panel>
        </section>
      ))}
      {own}
    </Page>
  );
}
