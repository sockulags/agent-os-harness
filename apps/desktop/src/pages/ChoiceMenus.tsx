import { liveModels } from "../threadSelection";
import { TRUST, TRUST_LABEL, TRUST_ORDER, TRUST_SHORT } from "./trust";
import { rememberLevel } from "./lastLevels";
import { ModelName } from "./ModelName";
import { Reasoning } from "./Reasoning";
import { Fragment, memo } from "react";
import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import type { ThreadChoice } from "../contracts/ThreadChoice";
import type { Trust } from "../contracts/Trust";
import type { ThreadView } from "../contracts/ThreadView";
import { IconChevronDown, IconShieldHalf } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn, providerName } from "@/lib/utils";

const chip = "font-normal data-popup-open:bg-muted";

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
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="secondary" size="xs" className={cn(chip, "min-w-0 shrink")} aria-label="Model" />}>
          <ModelName provider={meta.provider} model={modelName} />
          <IconChevronDown data-icon="inline-end" className="opacity-60 @max-[21rem]/composer:hidden" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" className="w-auto min-w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Model, from the next reply</DropdownMenuLabel>
            {models.length === 0 && <DropdownMenuLabel className="font-normal">The last test saw no model choice.</DropdownMenuLabel>}
            <DropdownMenuRadioGroup value={meta.model ?? ""} onValueChange={(value: string) => onChoice({ ...current, model: value })}>
              {models.map((option) => (
                <DropdownMenuRadioItem key={option.id} value={option.id}>
                  {option.name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
          {onSwitchAgent &&
            others.map((agent) => {
              // Spec 73: a model of another provider hands the thread over to it with that model.
              const offered = agent.models.length > 0 ? agent.models : [{ id: "", name: "Default model" }];
              const why = !agent.available ? (agent.reason ?? undefined) : busy ? "After this thread finishes working" : undefined;
              return (
                <Fragment key={agent.provider}>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup aria-label={providerName(agent.provider)}>
                    <DropdownMenuLabel>{providerName(agent.provider)}</DropdownMenuLabel>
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
        </DropdownMenuContent>
      </DropdownMenu>
      <Reasoning choice={choice} level={meta.thoughtLevel} fallback={meta.levelFallback} label="Reasoning, from the next reply"
        onPick={(thoughtLevel) => {
          rememberLevel(meta.provider, thoughtLevel);
          onChoice({ ...current, thoughtLevel });
        }} />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="xs" className={cn(chip, "text-muted-foreground")} aria-label="Permissions" title={TRUST[meta.trust]} />}
        >
          <IconShieldHalf data-icon="inline-start" />{TRUST_LABEL[meta.trust]}<span className="@max-[36rem]/composer:hidden">· {TRUST_SHORT[meta.trust]}</span>
          <IconChevronDown data-icon="inline-end" className="opacity-60 @max-[21rem]/composer:hidden" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" className="w-auto min-w-72">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Permissions, from the next reply</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={meta.trust} onValueChange={(value: Trust) => onChoice({ ...current, trust: value })}>
              {TRUST_ORDER.map((level) => (
                <DropdownMenuRadioItem key={level} value={level} className="items-start">
                  <span className="flex flex-col">
                    <span>{TRUST_LABEL[level]}</span>
                    <span className="text-xs text-muted-foreground">{TRUST[level]}</span>
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
});
