import type { MainAgentChoice } from "@/contracts/MainAgentChoice";

export function Reasoning({ choice, level }: { choice?: MainAgentChoice | null; level?: string | null }) {
  const selected = level ?? choice?.reasoning ?? choice?.defaultThoughtLevel;
  if (!selected) return null;
  const label = choice?.thoughtLevels.find(option => option.id === selected)?.name ?? selected;
  return <span aria-label="Reasoning level" title="Reasoning level" className="text-xs text-muted-foreground">{label}</span>;
}
