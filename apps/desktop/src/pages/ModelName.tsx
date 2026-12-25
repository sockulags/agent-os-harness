import { providerName } from "@/lib/utils";

/** The provider and its model. In a narrow composer the model alone, so every button keeps to one row. */
export function ModelName({ provider, model }: { provider: string; model?: string | null }) {
  const named = model && model !== "default";
  return (
    <span className="truncate">
      <span className={named ? "@max-[33rem]/composer:hidden" : undefined}>{providerName(provider)}</span>
      {model && <span className={named ? undefined : "@max-[33rem]/composer:hidden"}><span className="@max-[33rem]/composer:hidden"> · </span>{model}</span>}
    </span>
  );
}
