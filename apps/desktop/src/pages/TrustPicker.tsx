import { IconChevronDown, IconShieldHalf } from "@tabler/icons-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { Trust } from "@/contracts/Trust";
import { cn } from "@/lib/utils";
import { TRUST, TRUST_LABEL, TRUST_ORDER, TRUST_SHORT } from "./trust";

/** How much the agent may do without asking, with what each level means. */
export function TrustPicker({ level, onPick, className }: { level: Trust; onPick(level: Trust): void; className?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="xs" className={cn("min-w-0 font-normal", className)} aria-label="Permissions" title={TRUST[level]} />}>
        <IconShieldHalf data-icon="inline-start" />{TRUST_LABEL[level]}<span data-short className="opacity-75 @max-[36rem]/composer:hidden">· {TRUST_SHORT[level]}</span>
        <IconChevronDown data-icon="inline-end" className="@max-[33rem]/composer:hidden" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" className="w-auto min-w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Permissions</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={level} onValueChange={(picked: Trust) => onPick(picked)}>
            {TRUST_ORDER.map((value) => (
              <DropdownMenuRadioItem key={value} value={value} className="items-start">
                <span className="flex flex-col">
                  <span>{TRUST_LABEL[value]}</span>
                  <span className="text-xs text-muted-foreground">{TRUST[value]}</span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
