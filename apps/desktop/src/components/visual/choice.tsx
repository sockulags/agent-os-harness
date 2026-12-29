import { IconCheck } from "@tabler/icons-react";
import { createContext, useContext } from "react";
import { touch } from "@/lib/touch";
import { cn } from "@/lib/utils";
import { PartFrame, SURFACE } from "./frame";
import type { ChoiceSpec } from "./spec";

/** The message field of the thread a choice stands in. Picking writes there; only the user sends. */
export const DraftContext = createContext<{ draft: string; setDraft(text: string): void; focus(): void } | null>(null);

export function Choice({ spec }: { spec: ChoiceSpec }) {
  const { title, options, facts, say } = spec;
  const field = useContext(DraftContext);
  const lines = field?.draft.split("\n") ?? [];
  const names = options.map(({ name }) => name);
  const pick = (name: string) => {
    if (!field) return;
    const rest = lines.filter((line) => !names.includes(line));
    const kept = rest.join("\n").trim() ? rest : [];
    field.setDraft((lines.includes(name) ? kept : [...kept, name]).join("\n"));
    if (!touch()) field.focus();
  };
  // The same question stands on the same line in every option.
  const rows = { gridRow: `span ${1 + facts.length}` };
  return (
    <PartFrame title={title}>
      <div role="group" aria-label={title} className={cn("grid gap-2.5", options.length === 3 ? "@min-[36rem]:grid-cols-3" : "grid-cols-2")}>
        {options.map(({ name, facts: answers, recommended }) => {
          const picked = lines.includes(name);
          const inside = <>
            <span className="flex min-h-6 items-start gap-2">
              <span className="min-w-0 flex-1 text-pretty wrap-anywhere">
                <span className="font-semibold">{name}</span>
                {recommended && <span className="block text-[0.8125rem] text-primary">Recommended</span>}
              </span>
              {field && (
                <span aria-hidden className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full", picked ? "bg-primary text-primary-foreground" : "ring-1 ring-foreground/30 ring-inset")}>
                  {picked && <IconCheck className="size-3.5" stroke={2.5} />}
                </span>
              )}
            </span>
            {facts.map((fact) => (
              <span key={fact} className="block text-pretty wrap-anywhere">
                <span className="block text-[0.8125rem] text-muted-foreground">{fact}</span>{answers[fact] ?? "–"}
              </span>
            ))}
          </>;
          const look = cn("grid min-w-0 grid-rows-subgrid gap-y-2 rounded-xl px-3.5 py-3 text-left", SURFACE, picked && "ring-2 ring-primary dark:ring-primary");
          return field
            ? <button key={name} type="button" aria-pressed={picked} title={picked ? "Take it out of your message" : "Put it in your message"} onClick={() => pick(name)}
              style={rows} className={cn(look, "cursor-pointer hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring")}>{inside}</button>
            : <div key={name} style={rows} className={look}>{inside}</div>;
        })}
      </div>
      {say && <p className="mt-2 text-pretty">{say}</p>}
    </PartFrame>
  );
}
