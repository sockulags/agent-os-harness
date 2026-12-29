import type { SettingOption } from "../contracts/SettingOption";
import { providerName, settingWords } from "@/lib/utils";
import { place } from "./settingGroups";
import { TRUST_LABEL } from "./trust";

/** The words around each setting. What a setting can hold comes from the core. */

/** The key as people read it. `roles.builder.provider` reads as Builder · Provider. */
export function settingLabel(key: string): string {
  if (key === "agentOs") return "Agent OS source";
  const known = place(key);
  if (known?.name) return known.part ? `${known.name} · ${known.part}` : known.name;
  const parts = key.split(".");
  return (parts.length > 1 ? parts.slice(1) : parts).map(settingWords).join(" · ");
}

/** `"a"` reads as a, and a missing value as unset. */
export function shown(json: string | null): string {
  if (json === null || json === "null") return "unset";
  return json.startsWith('"') ? (JSON.parse(json) as string) : json;
}

const ROLES: Record<string, string> = {
  reader: "Reads and explores without changing files.",
  builder: "Makes the changes.",
  verifier: "Checks that the changes work.",
  reviewer: "Reviews the finished changes.",
  judge: "Decides between alternatives.",
};

export function settingAbout(key: string): string | undefined {
  const [section, role = "", part] = key.split(".");
  if (section === "roles" && part === "provider") return ROLES[role];
  return place(key)?.about;
}

/** What an unset value means. */
export function unsetWords(key: string): string {
  if (key.startsWith("roles.") && key.endsWith(".provider")) return "Same as the main agent";
  if (key.endsWith(".model") || key.startsWith("probe.models.")) return "Provider's default";
  return "Not set";
}

const VALUES: Record<string, Record<string, string>> = {
  "threads.defaultTrust": TRUST_LABEL,
  "dictation.language": { sv: "Swedish", en: "English" },
  "threads.followUp": { steer: "Reaches the agent now", queue: "Waits for the next turn" },
};

export function optionLabel(key: string, option: SettingOption): string {
  if (option.name) return option.name;
  const known = VALUES[key]?.[option.value];
  if (known) return known;
  return key.startsWith("roles.") ? providerName(option.value) : settingWords(option.value);
}
