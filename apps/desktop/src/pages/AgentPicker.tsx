import { Fragment } from "react";
import { IconChevronDown } from "@tabler/icons-react";

import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { providerName } from "@/lib/utils";
import { ModelName } from "./ModelName";

/** The kept models. The default gets its own row when it is not one of them. */
function rowsOf(agent: MainAgentChoice) {
  if (agent.models.some((option) => option.id === agent.defaultModel)) return agent.models;
  const name = agent.allModels.find((option) => option.id === agent.defaultModel)?.name ?? agent.defaultModel;
  return [{ id: "", name: name ? `Default (${name})` : "Default model" }, ...agent.models];
}

/** Spec 63: provider and model in one pick, as in a thread. An empty model keeps the provider's default. */
export function AgentPicker({ agents, chosen, model, onPick }: {
  agents: MainAgentChoice[];
  chosen: MainAgentChoice | null;
  model: string;
  onPick(provider: string, model: string): void;
}) {
  if (agents.length === 0) return null;
  const wanted = model || chosen?.defaultModel;
  const name = chosen?.allModels.find((option) => option.id === wanted)?.name ?? wanted;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="secondary" size="xs" className="min-w-0 shrink font-normal data-popup-open:bg-muted" aria-label="Model" />}>
        {chosen ? <ModelName provider={chosen.provider} model={name} /> : "Choose a model"}
        <IconChevronDown data-icon="inline-end" className="opacity-60 @max-[21rem]/composer:hidden" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" className="w-auto max-w-80 min-w-56">
        {agents.map((agent, index) => {
          const rows = rowsOf(agent);
          const current = model || (rows.some((row) => row.id === "") ? "" : agent.defaultModel);
          return (
            <Fragment key={agent.provider}>
              {index > 0 && <DropdownMenuSeparator />}
              <DropdownMenuGroup aria-label={providerName(agent.provider)}>
                <DropdownMenuLabel>{providerName(agent.provider)}</DropdownMenuLabel>
                {agent.available ? (
                  <DropdownMenuRadioGroup value={agent.provider === chosen?.provider ? current : null} onValueChange={(picked: string) => onPick(agent.provider, picked)}>
                    {rows.map((row) => <DropdownMenuRadioItem key={row.id} value={row.id}>{row.name}</DropdownMenuRadioItem>)}
                  </DropdownMenuRadioGroup>
                ) : <p className="px-2 pb-1.5 text-xs text-muted-foreground">Not available: {agent.reason}</p>}
              </DropdownMenuGroup>
            </Fragment>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
