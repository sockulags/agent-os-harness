import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import { fieldClass, selectClass } from "@/components/page";
import { cn, providerName } from "@/lib/utils";

type Save = (key: string, value: string) => void;

/** Some agents offer a level called Default themselves; then that one stands for no choice. */
function levels(choice: MainAgentChoice) {
  const fallback = choice.thoughtLevels.find((level) => level.id === choice.defaultThoughtLevel)?.name ?? choice.defaultThoughtLevel;
  const own = choice.thoughtLevels.find((level) => level.id.toLowerCase() === "default" || level.name.toLowerCase() === "default");
  const options = own ? choice.thoughtLevels : [{ id: "", name: fallback ? `Default (${fallback})` : "Default" }, ...choice.thoughtLevels];
  const current = choice.reasoning ?? (own ? own.id : "");
  return { own, options, current };
}

/** One line that says what the pickers offer, shown while the settings are folded away. */
export function pickerSummary(choice: MainAgentChoice | undefined): string | null {
  if (!choice || (choice.allModels.length === 0 && choice.thoughtLevels.length === 0)) return null;
  const parts: string[] = [];
  if (choice.allModels.length > 0) parts.push(`${choice.models.length} of ${choice.allModels.length} models`);
  if (choice.thoughtLevels.length > 0) {
    const { options, current } = levels(choice);
    parts.push(`Reasoning ${options.find((level) => level.id === current)?.name ?? current}`);
  }
  return parts.join(" · ");
}

/** Spec 63: the models a provider's pickers offer, set here once instead of picked from in every thread. */
function PickerModels({ choice, onSave }: { choice: MainAgentChoice; onSave: Save }) {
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
    <fieldset className="flex min-w-0 flex-col gap-1.5" aria-label={`Models for ${providerName(choice.provider)}`}>
      <legend className="mb-1.5 text-sm font-medium">Models in the pickers</legend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-x-3 gap-y-1">
        {choice.allModels.map((model) => {
          const on = kept.has(model.id);
          const last = on && kept.size === 1;
          return (
            <label key={model.id} title={last ? "The pickers need at least one model" : undefined}
              className={cn("flex items-center gap-2 rounded-md py-1 text-sm", last ? "cursor-not-allowed" : "cursor-pointer", !on && "text-muted-foreground")}>
              <input type="checkbox" checked={on} disabled={last} onChange={() => toggle(model.id)}
                className="size-3.5 accent-teal-600 dark:accent-teal-400" />
              {model.name}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Spec 63: one reasoning level per provider, for the main agent and every worker on it. */
function PickerReasoning({ choice, onSave }: { choice: MainAgentChoice; onSave: Save }) {
  if (choice.thoughtLevels.length === 0) return null;
  const { own, options, current } = levels(choice);
  return (
    <label className={cn(fieldClass, "max-w-56")}>
      Reasoning
      <select className={selectClass} value={current}
        onChange={(event) => {
          const level = options.find((option) => option.id === event.target.value);
          if (!level) return;
          onSave(`pickers.${choice.provider}.reasoning`, level.id === "" || level === own ? "null" : JSON.stringify(level.id));
        }}>
        {options.map((level) => <option key={level.id} value={level.id}>{level.name}</option>)}
      </select>
    </label>
  );
}

export function ProviderPickers({ choice, onSave }: { choice: MainAgentChoice; onSave: Save }) {
  return (
    <div className="flex flex-col gap-4">
      <PickerReasoning choice={choice} onSave={onSave} />
      <PickerModels choice={choice} onSave={onSave} />
    </div>
  );
}
