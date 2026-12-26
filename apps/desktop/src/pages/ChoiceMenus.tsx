import { liveModels } from "../threadSelection";
import { rememberLevel } from "./lastLevels";
import { SetupMenu } from "./SetupMenu";
import { Fragment, memo } from "react";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ThreadChoice } from "../contracts/ThreadChoice";
import type { ThreadView } from "../contracts/ThreadView";
import { DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { providerName } from "@/lib/utils";

/** Model, effort and permissions of a thread that has begun. */
export const ChoiceMenus = memo(function ChoiceMenus({
  meta,
  choice,
  onChoice,
  agents = [],
  onSwitchAgent,
  busy = false,
}: {
  meta: ThreadView["meta"];
  choice: MainAgentChoice | null;
  onChoice(choice: ThreadChoice): void;
  agents?: MainAgentChoice[];
  onSwitchAgent?(provider: string, model?: string | null): void;
  busy?: boolean;
}) {
  const others = agents.filter((agent) => agent.installed && agent.provider !== meta.provider);
  const current: ThreadChoice = { model: meta.model, thoughtLevel: meta.thoughtLevel, trust: meta.trust };
  const models = liveModels(meta, choice?.models ?? []);
  const modelName = meta.confirmedModelName ?? choice?.allModels.find((option) => option.id === meta.model)?.name ?? meta.model ?? "default";
  return (
    <SetupMenu provider={meta.provider} model={modelName} choice={choice} level={meta.thoughtLevel} fallback={meta.levelFallback} trust={meta.trust} when="Counts from the next reply"
      onLevel={(thoughtLevel) => {
        rememberLevel(meta.provider, thoughtLevel);
        onChoice({ ...current, thoughtLevel });
      }}
      onTrust={(trust) => onChoice({ ...current, trust })}>
      <DropdownMenuGroup>
        <DropdownMenuLabel>{providerName(meta.provider)}</DropdownMenuLabel>
        {models.length === 0 && <DropdownMenuLabel className="font-normal">The last test saw no model choice.</DropdownMenuLabel>}
        <DropdownMenuRadioGroup value={meta.model ?? ""} onValueChange={(value: string) => onChoice({ ...current, model: value })}>
          {models.map((option) => (
            <DropdownMenuRadioItem key={option.id} value={option.id} closeOnClick={false}>
              {option.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
      {onSwitchAgent &&
        others.map((agent) => {
          // Spec 73: a model of another provider hands the thread over to it with that model.
          const offered = agent.models.length > 0 ? agent.models : [{ id: "", name: "Default model" }];
          const why = !agent.available ? (agent.reason ?? undefined) : busy ? "When this thread is done working" : undefined;
          return (
            <Fragment key={agent.provider}>
              <DropdownMenuSeparator />
              <DropdownMenuGroup aria-label={providerName(agent.provider)}>
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <DropdownMenuLabel>{providerName(agent.provider)}</DropdownMenuLabel>
                  {why && <span className="ml-auto pr-2 text-xs text-muted-foreground">{why}</span>}
                </div>
                <DropdownMenuRadioGroup value="" onValueChange={(model: string) => onSwitchAgent(agent.provider, model || null)}>
                  {offered.map((option) => (
                    <DropdownMenuRadioItem key={option.id} value={option.id} disabled={!agent.available || busy} title={why}>
                      {option.name}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </Fragment>
          );
        })}
    </SetupMenu>
  );
});
