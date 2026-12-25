import { IconArrowBackUp, IconArrowBackUpDouble } from "@tabler/icons-react";

import { cn } from "@/lib/utils";
import type { Approval } from "../contracts/Approval";
import { categories, effects } from "./commandCategories";

const TITLE = {
  command: "Allow the agent to run this?",
  files: "Allow the agent to change this?",
  tool: "Allow the agent to use this tool?",
};

/** Why Harness asks, and where to change it. */
function reason({ why, action }: Approval): string {
  switch (why.type) {
    case "askMe": return `This thread is set to Ask me, so Harness asks before every ${action === "command" ? "command" : action === "files" ? "change" : "tool that may change something"}.`;
    case "category": return `${categories[why.category][0]} is set to Ask under Settings → Permissions.`;
    case "pattern": return `One of your own rules under Settings → Permissions matches: ${why.pattern}`;
    case "ownFile": return "This is one of Harness's own files.";
    case "projectChat": return "A project's chat leaves changes to its threads.";
  }
}

/** What the user is asked to allow: the whole of it, what it does, whether it can be undone and why Harness asks. */
export function ApprovalDetails({ approval }: { approval: Approval }) {
  const { action, subject, why, purpose } = approval;
  const known = approval.effects.map((category) => ({ category, ...effects[category] })).sort((a, b) => Number(b.final) - Number(a.final));
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <p className="pr-14 font-medium pointer-coarse:pr-20">{TITLE[action]}</p>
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
      <p className="text-xs text-muted-foreground wrap-anywhere">{reason(approval)}</p>
    </div>
  );
}
