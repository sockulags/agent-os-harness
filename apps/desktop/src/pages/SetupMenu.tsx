import { IconChevronDown, IconShieldCheck, IconShieldQuestion, IconShieldOff } from "@tabler/icons-react";
import type { ReactNode } from "react";

import type { LevelFallback } from "@/contracts/LevelFallback";
import type { MainAgentChoice } from "@/contracts/MainAgentChoice";
import type { Trust } from "@/contracts/Trust";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { ModelName } from "./ModelName";
import { TRUST, TRUST_LABEL, TRUST_ORDER, TRUST_SHORT } from "./trust";

/** The level an agent runs at: the picked one, else the provider's starting level. */
export function levelOf(choice: MainAgentChoice | null | undefined, picked: string | null | undefined): string | null {
  return picked ?? choice?.reasoning ?? choice?.defaultThoughtLevel ?? null;
}

interface Props {
  /** Null until one can be chosen. */
  provider: string | null;
  model?: string | null;
  choice: MainAgentChoice | null | undefined;
  level: string | null;
  /** Set when the live session's model did not offer the level. */
  fallback?: LevelFallback | null;
  trust: Trust;
  /** Said where a change waits for the next reply. */
  when?: string;
  onLevel(level: string): void;
  onTrust(trust: Trust): void;
  /** The models, which a new thread and a running one offer differently. */
  children: ReactNode;
}

export const CONTROL = "@container/composer flex w-full gap-1 *:bg-input/50 *:rounded-lg *:first:flex-1";

function Picker({ label, value, title, when, children }: {
  label: "Model" | "Effort" | "Permissions";
  value: ReactNode;
  title: string;
  when?: string;
  children: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="xs" title={title}
        className={cn("h-8 gap-1 px-1.5 text-[13px] font-normal max-sm:min-h-10 @max-[24rem]/composer:gap-0.5 @max-[24rem]/composer:px-1 @max-[24rem]/composer:text-xs @max-[20rem]/composer:px-0.5",
          label === "Model" ? "min-w-0 shrink font-medium" : "text-muted-foreground")} />}>
        <span className="sr-only">{label}: </span>
        {value}
        <IconChevronDown aria-hidden className="size-3 opacity-60 @max-[20rem]/composer:size-2.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" className={cn("max-w-[94vw] bg-popover/95 p-1.5 [overflow-wrap:anywhere] [&_[role=menuitemradio]]:rounded-lg [&_[aria-checked=true]]:bg-primary/10 [&_[aria-checked=true]]:text-primary",
        label === "Model" ? "w-64" : label === "Effort" ? "w-44" : "w-80")}>
        <p className="px-2 py-1.5 text-xs text-muted-foreground">{label}{when && ` · ${when}`}</p>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SetupMenu({ provider, model, choice, level, fallback, trust, when, onLevel, onTrust, children }: Props) {
  const levels = choice?.thoughtLevels ?? [];
  const selected = levelOf(choice, level);
  const name = levels.find((option) => option.id === selected)?.name ?? selected;
  const effort = !fallback ? name : fallback.runsOn ? `${fallback.runsOn} instead of ${name}` : `${name} not available`;
  const permissions = `Permissions: ${TRUST_LABEL[trust]} — ${TRUST_SHORT[trust]}.`;
  return (
    <>
      <Picker label="Model" title={[provider, model].filter(Boolean).join(" · ") || "Choose a model"} when={when}
        value={provider ? <ModelName provider={provider} model={model} /> : "Choose a model"}>
        <div className="space-y-2">{children}</div>
      </Picker>
      {levels.length > 0 && (
        <Picker label="Effort" title={effort || "Effort"} when={when}
          value={<span className="max-w-32 truncate @max-[28rem]/composer:max-w-16">{effort || "Effort"}</span>}>
          <DropdownMenuRadioGroup value={selected ?? ""} onValueChange={onLevel}>
            {levels.map((option) => <DropdownMenuRadioItem key={option.id} value={option.id}>{option.name}</DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
        </Picker>
      )}
      <Picker label="Permissions" value={TRUST_LABEL[trust]} when={when}
        title={trust === "standard" ? `${permissions} You choose what counts as risky under Settings → Permissions.` : permissions}>
        <TrustChoices level={trust} onPick={onTrust} />
      </Picker>
    </>
  );
}

const permissionIcons = { ask: IconShieldQuestion, standard: IconShieldCheck, full: IconShieldOff };

export function TrustChoices({ level, onPick }: { level: Trust; onPick(level: Trust): void }) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuRadioGroup value={level} onValueChange={onPick}>
        {TRUST_ORDER.map((value) => {
          const Icon = permissionIcons[value];
          return (
            <DropdownMenuRadioItem key={value} value={value} className="gap-2.5 py-2">
              <Icon aria-hidden />
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{TRUST_LABEL[value]}</span>
                <span className="text-xs text-muted-foreground">{TRUST[value]}</span>
              </span>
            </DropdownMenuRadioItem>
          );
        })}
      </DropdownMenuRadioGroup>
    </DropdownMenuGroup>
  );
}
