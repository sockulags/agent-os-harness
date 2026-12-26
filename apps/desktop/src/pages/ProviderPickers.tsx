import { IconCheck } from "@tabler/icons-react";

import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import { providerName } from "@/lib/utils";

/** Spec 63: the models the composer and `delegate` offer, set here once instead of picked from in every thread. */
export function ProviderModels({ choice, onSave }: { choice: MainAgentChoice; onSave(key: string, value: string): void }) {
  if (choice.allModels.length === 0) return null;
  const kept = new Set(choice.models.map((model) => model.id));
  const toggle = (id: string) => {
    const next = choice.allModels.map((model) => model.id).filter((model) => (model === id ? !kept.has(id) : kept.has(model)));
    if (next.length === 0) return;
    // Every model kept is the same as no list, which also keeps models a later probe finds.
    const value = next.length === choice.allModels.length ? [] : next;
    onSave(`pickers.${choice.provider}.models`, JSON.stringify(value));
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-muted-foreground">Models to choose from</span>
      <div role="group" aria-label={`Models for ${providerName(choice.provider)}`} className="flex flex-wrap gap-1.5">
        {choice.allModels.map((model) => {
          const on = kept.has(model.id);
          const last = on && kept.size === 1;
          return (
            <button key={model.id} type="button" aria-pressed={on} aria-disabled={last} onClick={() => toggle(model.id)}
              title={last ? "The composer needs at least one model" : undefined}
              className="flex items-center gap-1 rounded-[10px] border border-border px-2.5 py-1 pointer-coarse:min-h-10 pointer-coarse:px-3 text-xs text-muted-foreground transition-colors outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 aria-disabled:cursor-not-allowed aria-pressed:border-primary/40 aria-pressed:bg-primary/10 aria-pressed:text-foreground">
              {on && <IconCheck className="size-3 text-primary" aria-hidden />}
              {model.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
