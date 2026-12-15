import type { ThreadMode } from "../contracts/ThreadMode";
import type { ThreadView } from "../contracts/ThreadView";
import type { Trust } from "../contracts/Trust";

interface ModePickerProps {
  mode: ThreadMode;
  busy?: boolean;
  supported: boolean;
  onChange(mode: ThreadMode): void;
}

export function ModePicker({ mode, busy, supported, onChange }: ModePickerProps) {
  const hint = busy ? "Finish or stop the active turn and workers before switching."
    : !supported ? "Explore needs a provider with a probed read-only mode."
    : "Explore allows discussion and prototypes. Switch to Work for project changes.";
  return (
    <div role="group" aria-label="Conversation mode" title={hint} className="flex items-center rounded-lg bg-muted p-0.5">
      {(["work", "explore"] satisfies ThreadMode[]).map((value) => (
        <button type="button" key={value} aria-pressed={value === mode}
          disabled={busy || (value === "explore" && !supported)}
          className="rounded-md px-2 py-1 text-xs text-muted-foreground aria-pressed:bg-background aria-pressed:font-medium aria-pressed:text-foreground disabled:opacity-60"
          onClick={() => { if (mode !== value) onChange(value); }}>
          {value === "explore" ? "Explore" : "Work"}
        </button>
      ))}
    </div>
  );
}

export const TRUST_LABEL: Record<ThreadView["meta"]["trust"], string> = { ask: "Ask me", standard: "Auto", full: "Full" };

export const TRUST_ORDER: Trust[] = ["ask", "standard", "full"];

export const TRUST: Record<ThreadView["meta"]["trust"], string> = {
  ask: "follows every Agent OS step and asks before every change",
  standard: "runs on its own; asks only before merge, deploy, force-push, deleting data or sending messages",
  full: "asks nothing",
};
