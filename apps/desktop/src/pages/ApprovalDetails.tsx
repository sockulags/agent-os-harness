import { IconArrowBackUp, IconArrowBackUpDouble } from "@tabler/icons-react";

import { cn } from "@/lib/utils";
import type { Approval } from "../contracts/Approval";
import { effects } from "./commandCategories";

const TITLE = {
  command: "Allow the agent to run this?",
  files: "Allow the agent to change this?",
  tool: "Allow the agent to use this tool?",
};

/** Why Harness asks, when the card does not already show it. */
function reason({ why }: Approval): string | null {
  switch (why.type) {
    // The composer shows Ask me, and what the command does says which kind it is.
    case "askMe":
    case "category": return null;
    case "pattern": return `One of your own rules under Settings → Permissions matches: ${why.pattern}`;
    case "ownFile": return "This is one of Harness's own files.";
    case "projectChat": return "A project's chat leaves changes to its threads.";
  }
}

/** How an answer to a permission looks: what cannot be taken back is named, and never the button that draws the eye. */
export function permissionAnswer(option: string, approval?: Approval | null): { label: string; variant: "default" | "outline" | "secondary"; className?: string } {
  const lasting = approval?.effects.map((category) => effects[category]).filter((effect) => effect.final) ?? [];
  if (option !== "Allow") return { label: option, variant: lasting.length ? "secondary" : "outline" };
  if (!lasting.length) return { label: option, variant: "default" };
  return {
    label: lasting.length === 1 ? lasting[0]!.allow : "Allow anyway",
    variant: "outline",
    className: "border-red-600/50 text-red-700 hover:bg-red-500/10 hover:text-red-700 dark:border-red-400/50 dark:text-red-300 dark:hover:bg-red-500/10 dark:hover:text-red-300",
  };
}

/** What the user is asked to allow: the whole of it, what it does, whether it can be undone and why Harness asks. */
export function ApprovalDetails({ approval }: { approval: Approval }) {
  const { action, subject, why, purpose } = approval;
  const asked = reason(approval);
  const known = approval.effects.map((category) => ({ category, ...effects[category] })).sort((a, b) => Number(b.final) - Number(a.final));
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <p className="pr-8 font-medium pointer-coarse:pr-10">{TITLE[action]}</p>
      <pre tabIndex={0} aria-label={action === "command" ? "Command" : action === "files" ? "Change" : "Tool"} className="max-h-48 overflow-auto rounded-lg bg-muted/60 px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">{subject}</pre>
      {purpose && <p className="text-sm wrap-anywhere"><span className="text-muted-foreground">The agent says:</span> {purpose}</p>}
      {why.type === "ownFile" && <p className="text-sm">A change here can loosen what agents are allowed to do. Allow it only if you asked for it.</p>}
      {known.length > 0 && (
        <ul className="flex flex-col gap-2 text-sm" aria-label="What it does">
          {known.map(({ category, does, final, back }) => {
            const Icon = final ? IconArrowBackUpDouble : IconArrowBackUp;
            return (
              <li key={category}>
                <p>{does}</p>
                <p className={cn("flex items-start gap-1.5", final ? "text-red-700 dark:text-red-300" : "text-muted-foreground")}>
                  <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />{back}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {action === "command" && known.length === 0 && <p className="text-sm">Harness does not know what this command does. Read it before you allow it.</p>}
      {asked && <p className="text-xs text-muted-foreground wrap-anywhere">{asked}</p>}
    </div>
  );
}
