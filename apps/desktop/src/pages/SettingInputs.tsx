import { useState, type KeyboardEvent } from "react";

import type { SettingOption } from "../contracts/SettingOption";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn, providerName } from "@/lib/utils";
import { shown } from "./settingText";

interface Named { "aria-labelledby": string; "aria-describedby"?: string }

interface Field {
  named: Named;
  /** The saved value as JSON. */
  value: string;
  /** Takes JSON, and says whether it was saved. */
  onSave(value: string): Promise<boolean>;
  onProblem(problem: string | null): void;
}

interface Limits { min: number; max: number | null }

function outside(text: string, { min, max }: Limits): string | null {
  const number = Number(text);
  if (/^\d+$/.test(text) && Number.isSafeInteger(number) && number >= min && (max === null || number <= max)) return null;
  // The type's own ceiling is no advice.
  return max !== null && max < 100_000 ? `Enter a whole number from ${min} to ${max}.`
    : max !== null && number > max ? `Enter a whole number up to ${max}.` : `Enter a whole number, ${min} or more.`;
}

/** Escape gives up a draft, and only then leaves the dialog open. */
function onEscape(event: KeyboardEvent, dirty: boolean, drop: () => void) {
  if (event.key !== "Escape" || !dirty) return;
  event.preventDefault();
  event.stopPropagation();
  drop();
}

/** A number or a short text. It saves on Enter or with the button that shows once it differs. */
export function ShortText({ named, value, onSave, onProblem, limits, placeholder, optional }: Field & { limits?: Limits; placeholder?: string; optional?: boolean }) {
  const saved = value === "null" ? "" : shown(value);
  const [draft, setDraft] = useState<string | null>(null);
  const dirty = draft !== null && draft !== saved;
  const drop = () => { setDraft(null); onProblem(null); };
  const save = async () => {
    if (!dirty) return;
    const text = draft.trim();
    const problem = limits ? outside(text, limits) : null;
    if (problem) return onProblem(problem);
    // A refused change keeps what was typed, with the reason under it.
    if (await onSave(limits ? String(Number(text)) : !text && optional ? "null" : JSON.stringify(text))) setDraft(null);
  };
  return (
    <form noValidate className="flex w-full min-w-0 items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Input {...named} className={cn("min-w-0 flex-1", limits && "tabular-nums")} placeholder={placeholder} value={draft ?? saved}
        {...(limits && { type: "number", inputMode: "numeric", step: 1, min: limits.min, max: limits.max ?? undefined })}
        onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => onEscape(event, draft !== null, drop)} />
      {dirty && <Button type="submit" size="xs">Save</Button>}
    </form>
  );
}

function summary(value: string): string {
  const parsed: unknown = JSON.parse(value);
  if (parsed === null) return "Not set";
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return "None";
    return parsed.every((item) => typeof item === "string") && parsed.join(", ").length <= 60 ? parsed.join(", ") : `${parsed.length} entries`;
  }
  if (typeof parsed === "object" && Object.keys(parsed).length === 0) return "None";
  return shown(value);
}

/** A list with one entry per line, or JSON for a structure that has no form of its own. */
export function LongText({ named, value, onSave, onProblem, label, lines }: Field & { label: string; lines: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const drop = () => { setDraft(null); onProblem(null); };
  if (draft === null) {
    const open = () => {
      const parsed: unknown = JSON.parse(value);
      setDraft(lines ? (parsed as string[]).join("\n") : parsed === null ? "" : typeof parsed === "string" ? parsed : JSON.stringify(parsed, null, 2));
    };
    return (
      <div className="flex min-h-8 items-center gap-3">
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{summary(value)}</span>
        <Button variant="outline" size="xs" aria-label={`Edit ${label}`} onClick={open}>Edit</Button>
      </div>
    );
  }
  const text = lines ? JSON.stringify(draft.split(/\r?\n/).filter((line) => line.trim())) : draft.trim() || "null";
  return (
    <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void onSave(text).then((saved) => { if (saved) setDraft(null); }); }}>
      <Textarea {...named} autoFocus spellCheck={false} className="max-h-72 min-h-20 font-mono text-xs md:text-xs" value={draft}
        onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => onEscape(event, true, drop)} />
      <div className="flex gap-1.5">
        <Button type="submit" size="xs">Save</Button>
        <Button variant="ghost" size="xs" onClick={drop}>Cancel</Button>
      </div>
    </form>
  );
}

const chip = "flex pointer-coarse:min-h-10 items-center gap-1.5 rounded-[10px] border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 aria-disabled:cursor-not-allowed aria-pressed:border-primary/40 aria-pressed:bg-primary/10 aria-pressed:text-foreground";

/** Providers in the order they were picked, or any of them. */
export function ProviderList({ value, options, onSave, ...named }: Named & { value: string; options: SettingOption[]; onSave(value: string): void }) {
  const picked = JSON.parse(value) as string[] | null;
  const ids = [...new Set([...options.map((option) => option.value), ...(picked ?? [])])];
  const toggle = (id: string) => {
    const now = picked ?? [];
    const next = now.includes(id) ? now.filter((other) => other !== id) : [...now, id];
    // No provider at all would stop every thread, so the last one stays.
    if (next.length > 0) onSave(JSON.stringify(next));
  };
  return (
    <div {...named} role="group" className="flex flex-wrap items-center gap-1.5">
      <button type="button" className={chip} aria-pressed={picked === null} onClick={() => { if (picked !== null) onSave("null"); }}>Any provider</button>
      {ids.map((id) => {
        const place = picked?.indexOf(id) ?? -1;
        const last = place === 0 && picked?.length === 1;
        return (
          <button key={id} type="button" className={chip} aria-pressed={place >= 0} aria-label={place >= 0 ? `${place + 1}. ${providerName(id)}` : undefined} aria-disabled={last || undefined}
            title={last ? "Choose another provider before you remove this one" : undefined} onClick={() => toggle(id)}>
            {place >= 0 && <span className="font-semibold text-primary tabular-nums">{place + 1}</span>}
            {providerName(id)}
          </button>
        );
      })}
      {picked?.length === 0 && <span role="status" className="text-xs text-destructive">No provider may be used.</span>}
    </div>
  );
}
