import { IconChevronDown, IconGauge, IconShield, IconShieldOff } from "@tabler/icons-react";
import type { ReactNode } from "react";

import type { LevelFallback } from "@/contracts/LevelFallback";
import type { MainAgentChoice } from "@/contracts/MainAgentChoice";
import type { Trust } from "@/contracts/Trust";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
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

/** In a form the button looks like the fields above it. */
export const CONTROL = "@container/composer flex w-full *:h-8! *:flex-1 *:justify-start *:rounded-[10px] *:border-0 *:bg-input/50! *:px-3 *:text-sm *:text-foreground [&_svg:last-child]:ml-auto pointer-coarse:*:h-10!";

/** Who does the work and how: model, effort and permissions behind one button that says all three. It stays open, so several can be changed. */
export function SetupMenu({ provider, model, choice, level, fallback, trust, when, onLevel, onTrust, children }: Props) {
  const levels = choice?.thoughtLevels ?? [];
  const selected = levelOf(choice, level);
  const name = levels.find((option) => option.id === selected)?.name ?? selected;
  const effort = levels.length === 0 || !name ? null : !fallback ? name : fallback.runsOn ? `${fallback.runsOn} instead of ${name}` : `${name} not available`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="secondary" size="xs" className="h-8 min-w-0 shrink gap-2 font-normal data-popup-open:bg-muted max-sm:min-h-10 @max-[24rem]/composer:gap-1"
        title={[`Permissions: ${TRUST_LABEL[trust]} — ${TRUST_SHORT[trust]}.`, fallback && `This model does not offer ${name}.`, trust === "standard" && "You choose what counts as risky under Settings → Permissions."].filter(Boolean).join(" ")} />}>
        <span className="sr-only">Model, effort and permissions: </span>
        {provider ? <ModelName provider={provider} model={model} /> : "Choose a model"}
        {effort && <span className="flex min-w-0 items-center gap-1 border-l border-foreground/20 pl-2 @max-[20rem]/composer:hidden">
          <IconGauge aria-hidden /><span className="sr-only">Effort: </span><span className="truncate">{effort}</span>
        </span>}
        <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-semibold",
          trust === "full" ? "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200" : "bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-200")}>
          {trust === "full" ? <IconShieldOff aria-hidden /> : <IconShield aria-hidden />}
          <span className="@max-[33rem]/composer:sr-only">Permissions:</span> {TRUST_LABEL[trust]}
          <span className="sr-only">, {TRUST_SHORT[trust]}</span>
        </span>
        <IconChevronDown data-icon="inline-end" className="opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" className="w-auto max-w-[min(24rem,94vw)] min-w-[min(20rem,94vw)]">
        {when && <><p className="px-2 py-1.5 text-xs text-muted-foreground">{when}</p><DropdownMenuSeparator /></>}
        <p className="px-2 pt-1 text-sm font-semibold">Model</p>
        {children}
        {levels.length > 0 && <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel className="text-sm font-semibold text-foreground">Effort</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={selected ?? ""} onValueChange={(picked: string) => onLevel(picked)} className="flex flex-wrap gap-1 px-1 pb-1">
              {levels.map((option) => <DropdownMenuRadioItem key={option.id} value={option.id} closeOnClick={false} className="pr-3 pl-3 data-checked:bg-primary/15 data-checked:font-medium [&>[data-slot=dropdown-menu-radio-item-indicator]]:hidden">{option.name}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </>}
        <DropdownMenuSeparator />
        <TrustChoices level={trust} onPick={onTrust} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** How much the agent may do without asking, with what each level means. */
export function TrustChoices({ level, onPick }: { level: Trust; onPick(level: Trust): void }) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel className="text-sm font-semibold text-foreground">Permissions</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={level} onValueChange={(picked: Trust) => onPick(picked)}>
        {TRUST_ORDER.map((value) => (
          <DropdownMenuRadioItem key={value} value={value} closeOnClick={false} className="items-start">
            <span className="flex flex-col">
              <span>{TRUST_LABEL[value]}</span>
              <span className="text-xs text-muted-foreground">{TRUST[value]}</span>
            </span>
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuGroup>
  );
}
