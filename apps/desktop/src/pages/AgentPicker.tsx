import type { UsageSource } from "./ProviderUsage";
import { ProviderLeft } from "./QuotaNotice";
import { Fragment } from "react";

import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import { DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { providerName } from "@/lib/utils";

/** The kept models. The default gets its own row when it is not one of them. */
function rowsOf(agent: MainAgentChoice) {
  if (agent.models.some((option) => option.id === agent.defaultModel)) return agent.models;
  const name = agent.allModels.find((option) => option.id === agent.defaultModel)?.name ?? agent.defaultModel;
  return [{ id: "", name: name ? `Default (${name})` : "Default model" }, ...agent.models];
}

/** Spec 63: provider and model in one pick, as in a thread. An empty model keeps the provider's default. */
export function ModelChoices({ agents, chosen, model, usage, onPick }: Props) {
  return agents.map((agent, index) => {
    const rows = rowsOf(agent);
    const current = model || (rows.some((row) => row.id === "") ? "" : agent.defaultModel);
    return (
      <Fragment key={agent.provider}>
        {index > 0 && <DropdownMenuSeparator />}
        <DropdownMenuGroup aria-label={providerName(agent.provider)}>
          <DropdownMenuLabel className="flex justify-between gap-2">{providerName(agent.provider)}{agent.available && <ProviderLeft source={usage} provider={agent.provider} />}</DropdownMenuLabel>
          {agent.available ? (
            <DropdownMenuRadioGroup value={agent.provider === chosen?.provider ? current : null} onValueChange={(picked: string) => onPick(agent.provider, picked)}>
              {rows.map((row) => <DropdownMenuRadioItem key={row.id} value={row.id} closeOnClick={false}>{row.name}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          ) : <p className="px-2 pb-1.5 text-xs text-muted-foreground">Not available: {agent.reason}</p>}
        </DropdownMenuGroup>
      </Fragment>
    );
  });
}

/** The name of the model that runs when `model` is picked. */
export function modelName(chosen: MainAgentChoice | null, model: string) {
  const wanted = model || chosen?.defaultModel;
  return chosen?.allModels.find((option) => option.id === wanted)?.name ?? wanted;
}

interface Props {
  agents: MainAgentChoice[];
  chosen: MainAgentChoice | null;
  model: string;
  /** Tells which of them have little left. */
  usage?: UsageSource;
  onPick(provider: string, model: string): void;
}
