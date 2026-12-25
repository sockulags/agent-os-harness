import { IconChevronDown } from "@tabler/icons-react";

import type { LevelFallback } from "@/contracts/LevelFallback";
import type { MainAgentChoice } from "@/contracts/MainAgentChoice";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** The level an agent runs at: the picked one, else the provider's starting level. */
export function levelOf(choice: MainAgentChoice | null | undefined, picked: string | null | undefined): string | null {
  return picked ?? choice?.reasoning ?? choice?.defaultThoughtLevel ?? null;
}

/** Spec 63: how much the agent reasons, picked beside its model. */
export function Reasoning({ choice, level, fallback, label = "Reasoning", onPick }: {
  choice: MainAgentChoice | null | undefined;
  level: string | null;
  /** Set when the live session's model did not offer the level. */
  fallback?: LevelFallback | null;
  label?: string;
  onPick(level: string): void;
}) {
  const levels = choice?.thoughtLevels ?? [];
  const selected = levelOf(choice, level);
  if (levels.length === 0) return null;
  const name = levels.find((option) => option.id === selected)?.name ?? selected ?? "Reasoning";
  const shown = !fallback ? name : fallback.runsOn ? `${fallback.runsOn} instead of ${name}` : `${name} not available`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="xs" className="min-w-0 shrink font-normal text-muted-foreground data-popup-open:bg-muted" aria-label="Reasoning"
          title={fallback ? `This model does not offer ${name}.` : "How much the agent reasons"} />}
      >
        <span className="truncate">{shown}{!fallback && <span className="@max-[33rem]/composer:hidden"> effort</span>}</span>
        <IconChevronDown data-icon="inline-end" className="opacity-60 @max-[21rem]/composer:hidden" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" className="w-auto min-w-40">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{label}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={selected ?? ""} onValueChange={(picked: string) => onPick(picked)}>
            {levels.map((option) => <DropdownMenuRadioItem key={option.id} value={option.id}>{option.name}</DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
