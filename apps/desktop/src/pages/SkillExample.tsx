import { useState } from "react";
import type { SkillInfo } from "@/contracts/SkillInfo";
import { providerName } from "@/lib/utils";
import { isThreadCopy } from "@/lib/project";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

function example(name: string) {
  if (name === "present") return "Draw a diagram of a purchase with three steps: cart, payment and receipt.";
  if (name === "proof") return "Check whether 3 items at $12 with a 10% discount cost $32.40. Show your evidence.";
  return "Demonstrate this skill with a small example. Explain the result without changing files.";
}

interface Props {
  skill: SkillInfo;
  command: string;
  provider: string;
  project: string | null;
  busy: boolean;
  onRun(text: string): void;
}

export function SkillExample({ skill, command, provider, project, busy, onRun }: Props) {
  const [text, setText] = useState(() => example(skill.name));
  const copy = project && isThreadCopy(project);
  return (
    <details className="mt-1 text-sm">
      <summary className="w-fit cursor-pointer py-1 font-medium text-primary pointer-coarse:min-h-10">Try /{skill.name}</summary>
      <div className="flex flex-col gap-2 py-2">
        <label className="flex flex-col gap-1">
          <span className="font-mono">/{command}</span>
          <Textarea aria-label={`Example for /${command}`} value={text} disabled={busy} onChange={event => setText(event.target.value)} />
        </label>
        <p className="text-muted-foreground wrap-anywhere">
          {copy ? "Choose the original folder in a new thread before trying this skill." : !provider ? "Choose a provider in the message box first."
            : `Starts a new thread with ${providerName(provider)} · Ask me · ${project ?? "No folder"}. Counts toward your usage limit.`}
        </p>
        <Button size="sm" className="self-start" disabled={busy || Boolean(copy) || !provider || !text.trim()}
          onClick={() => onRun(`/${command} ${text.trim()}`)}>Run example</Button>
      </div>
    </details>
  );
}
