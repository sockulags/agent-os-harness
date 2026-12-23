import { plain } from "./plain";

export { cn } from "cn"

/** Names that do not read well spelled out from the key. */
const SECTION_NAMES: Record<string, string> = {
  mcp: "MCP", mcpServers: "MCP servers", renderMaxKb: "Render max KB", attachmentMaxMb: "Attachment max MB",
};

/** `maxParallel` reads as Max parallel. */
export function settingWords(part: string): string {
  if (SECTION_NAMES[part]) return SECTION_NAMES[part];
  const spaced = part.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Spec 72: `checks.commands.forms` reads as Checks · Commands · Forms. */
export function settingName(key: string): string {
  return key.split(".").map(settingWords).join(" · ");
}

/** A provider id as people read it: `claude` becomes Claude. */
export function providerName(id: string) {
  return id.charAt(0).toUpperCase() + id.slice(1);
}

/** A failure in words for the user. Every page shows its errors through this. */
// eslint-disable-next-line no-restricted-syntax
export const message = (error: unknown) => plain(error instanceof Error ? error.message : String(error));
