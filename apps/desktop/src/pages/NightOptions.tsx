import { IconMoon } from "@tabler/icons-react";

export function NightOptions({ text, update }: { text: string; update(value: string): void }) {
  const match = /^\s*(?:\/night(?=\s|$)(?:\s+(?:until|till)\s+(\d\d:\d\d))?|nattarbete:|jag går och lägger mig\.|i'm going to bed\.)\s*/i.exec(text);
  if (!match) return null;
  return <div className="flex flex-wrap items-center gap-2 px-4 pt-3 text-xs text-muted-foreground">
    <IconMoon className="size-4" />
    <span>Night work · current permissions</span>
    <label className="ml-auto flex items-center gap-2">
      Pause at
      <input type="time" aria-label="Night stop time" value={match[1] ?? ""}
        onChange={event => {
          const until = event.target.value ? " until " + event.target.value : "";
          update("/night" + until + " " + text.slice(match[0].length));
        }} />
    </label>
  </div>;
}
