import { cn } from "@/lib/utils";
import type { Approval } from "../contracts/Approval";
import type { Overwrites } from "../contracts/Overwrites";
import { effects } from "./commandCategories";

const TITLE = {
  command: "Allow the agent to run this?",
  files: "Allow the agent to change this?",
  tool: "Allow the agent to use this tool?",
};

/** What a permission asks for, in the same words wherever it is named. */
export const approvalTitle = ({ action, overwrites }: Approval) => overwrites ? `Allow a force push to ${overwrites.branch}?` : TITLE[action];

/** Why Harness asks, when the card does not already show it. */
export function reason({ why }: Approval): string | null {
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

/** The choice to wait, in the words the core sends to the agent: anything but Allow keeps it from going on. */
export const LATER = "Not until the checks are done";
export const FIRST = "Finish the checks first";

/** The words of the button that was pressed. */
export const pressed = (answer: string, approval?: Approval | null) => approval ? answer === LATER ? FIRST : permissionAnswer(answer, approval).label : answer;

/** What this force push takes, instead of what force pushes can take. */
function Overwritten({ commits }: Overwrites) {
  return <span title="Counted when the repository was last fetched">{commits
    ? `${commits} ${commits === 1 ? "commit disappears" : "commits disappear"}.`
    : "No commit known here disappears."}</span>;
}

/** The newest of them by name: whose work it is decides the answer. */
function Lost({ commits, latest }: Overwrites) {
  if (!latest.length) return null;
  return (
    <ul className="mt-2 mb-1 flex flex-col gap-1 border-l-2 pl-3" aria-label="Commits that disappear">
      {latest.map(({ subject, author }, index) => <li key={index} className="flex min-w-0 gap-2">
        <span className="truncate" title={subject}>{subject}</span><span className="shrink-0 text-muted-foreground">{author}</span>
      </li>)}
      {commits > latest.length && <li className="text-muted-foreground">and {commits - latest.length} more</li>}
    </ul>
  );
}

/** What the user is asked to allow: the whole of it, what it does, whether it can be undone and why Harness asks. */
export function ApprovalDetails({ approval }: { approval: Approval }) {
  const { action, subject, why, purpose, overwrites } = approval;
  const asked = reason(approval);
  const known = approval.effects.map((category) => ({ category, ...effects[category] })).sort((a, b) => Number(b.final) - Number(a.final));
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <p className="text-[0.9375rem] font-medium">{approvalTitle(approval)}</p>
      {known.length > 0 && (
        <ul className="flex flex-col gap-2 text-sm" aria-label="What it does">
          {known.map(({ category, does, final, back }) => (
            <li key={category}>
              {/* What goes and that it is gone are one thought, so they are one line. */}
              <p>
                <span className={cn(final && "font-medium")}>{category === "forcePush" && overwrites ? <Overwritten {...overwrites} /> : does}</span>{" "}
                <span className={final ? "text-red-700 dark:text-red-300" : "text-muted-foreground"}>{back}</span>
              </p>
              {category === "forcePush" && overwrites && <Lost {...overwrites} />}
            </li>
          ))}
        </ul>
      )}
      <pre tabIndex={0} aria-label={action === "command" ? "Command" : action === "files" ? "Change" : "Tool"} className="max-h-48 overflow-auto rounded-lg bg-foreground/[0.06] px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">{subject}</pre>
      {purpose && <p className="text-sm wrap-anywhere"><span className="text-muted-foreground">The agent says:</span> {purpose}</p>}
      {why.type === "ownFile" && <p className="text-sm">A change here can loosen what agents are allowed to do. Allow it only if you asked for it.</p>}
      {action === "command" && known.length === 0 && <p className="text-sm">Harness does not know what this command does. Read it before you allow it.</p>}
      {asked && <p className="text-xs text-muted-foreground wrap-anywhere">{asked}</p>}
    </div>
  );
}
