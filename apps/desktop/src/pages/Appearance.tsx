import { message } from "@/lib/utils";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { touch } from "@/lib/touch";
import { ErrorText, Panel } from "@/components/page";
import { Switch } from "@/components/ui/switch";
import { Segmented } from "@/components/segmented";
import type { SettingValue } from "../contracts/SettingValue";
import { DISPLAY, setDisplay, useDisplay, type DisplayKey } from "../display";

function Line({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-sm">
      <span className="min-w-0">
        {label}
        {note && <span className="block text-xs text-muted-foreground">{note}</span>}
      </span>
      {children}
    </div>
  );
}

function Look({ name }: { name: DisplayKey }) {
  const { label, options } = DISPLAY[name];
  return <Line label={label}><Segmented label={label} value={useDisplay(name)} options={options} onChange={(value) => setDisplay(name, value)} /></Line>;
}

export const NOTIFY = "threads.notify";

function Notify({ setting, onChange }: { setting: SettingValue; onChange(key: string, value: string): Promise<void> }) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  return (
    <>
      <Line label="Notifications" note="When a thread finishes or needs you">
        <Switch aria-label="Notifications" checked={setting.value === "true"} disabled={saving} onChange={(on) => {
          setSaving(true);
          setProblem("");
          onChange(setting.key, String(on)).catch((failure: unknown) => setProblem(message(failure)))
            .finally(() => setSaving(false));
        }} />
      </Line>
      {problem && <ErrorText className="text-xs">{problem}</ErrorText>}
    </>
  );
}

/** The settings most people look for, before everything the settings file holds. */
export function Appearance({ notify, onChange, onShortcuts }: { onShortcuts?(): void; notify?: SettingValue; onChange(key: string, value: string): Promise<void> }) {
  return (
    <section aria-label="Appearance and notifications">
      <Panel className="gap-2">
        {(Object.keys(DISPLAY) as DisplayKey[]).map((name) => <Look key={name} name={name} />)}
        {notify && <Notify setting={notify} onChange={onChange} />}
        {onShortcuts && !touch() && <Line label="Keyboard shortcuts"><Button variant="outline" size="xs" onClick={onShortcuts}>Show</Button></Line>}
      </Panel>
    </section>
  );
}
