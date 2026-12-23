import { useId, useState, type ReactNode } from "react";
import { IconRestore } from "@tabler/icons-react";

import type { SettingControl } from "../contracts/SettingControl";
import type { SettingValue } from "../contracts/SettingValue";
import { ErrorText, selectClass } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { message } from "@/lib/utils";
import { LongText, ProviderList, ShortText } from "./SettingInputs";
import { optionLabel, settingAbout, settingLabel, unsetWords } from "./settingText";

/** One setting with the control its kind needs. The core checks every change; a refusal shows under it. */
export function SettingRow({ setting, control = { kind: "json" }, onChange }: {
  setting: SettingValue; control?: SettingControl; onChange(key: string, value: string): Promise<void>;
}) {
  const id = useId();
  /** The value on its way to the file, shown until the page has loaded it. */
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const label = settingLabel(setting.key);
  const about = settingAbout(setting.key);
  const value = pending ?? setting.value;
  const save = async (next: string) => {
    if (pending !== null) return false;
    setPending(next);
    setProblem(null);
    try {
      await onChange(setting.key, next);
      return true;
    } catch (failure) {
      setProblem(message(failure));
      return false;
    } finally {
      setPending(null);
    }
  };
  const named = { "aria-labelledby": `${id}-label`, "aria-describedby": about ? `${id}-about` : undefined };
  const field = { named, value: setting.value, onSave: save, onProblem: setProblem };

  let input: ReactNode;
  let wide = false;
  switch (control.kind) {
    case "switch":
      input = <Switch {...named} checked={value === "true"} onChange={(on) => void save(String(on))} />;
      break;
    case "choice": {
      const current = value === "null" ? "" : (JSON.parse(value) as string);
      input = (
        <select {...named} className={selectClass} value={current} onChange={(event) => void save(event.target.value ? JSON.stringify(event.target.value) : "null")}>
          {(control.optional || !current) && <option value="">{unsetWords(setting.key)}</option>}
          {current && !control.options.some((option) => option.value === current) && <option value={current}>{current} (not available)</option>}
          {control.options.map((option) => <option key={option.value} value={option.value}>{optionLabel(setting.key, option)}</option>)}
        </select>
      );
      break;
    }
    case "many":
      wide = true;
      input = <ProviderList {...named} value={value} options={control.options} onSave={(next) => void save(next)} />;
      break;
    case "number":
      input = <ShortText {...field} limits={control} />;
      break;
    case "text":
      input = <ShortText {...field} placeholder={control.optional ? unsetWords(setting.key) : undefined} optional={control.optional} />;
      break;
    case "lines":
    case "json":
      wide = true;
      input = <LongText {...field} label={label} lines={control.kind === "lines"} />;
  }
  return (
    <li className="flex flex-col gap-1 py-2.5" aria-label={setting.key} aria-busy={pending !== null}>
      <div className={wide ? "flex flex-col gap-2" : "flex flex-col gap-2 @min-[30rem]:flex-row @min-[30rem]:items-center @min-[30rem]:gap-4"}>
        <div className="min-w-0 flex-1">
          <span id={`${id}-label`} className="text-sm" title={setting.key}>{label}</span>
          {about && <p id={`${id}-about`} className="mt-0.5 max-w-prose text-xs leading-relaxed text-pretty text-muted-foreground">{about}</p>}
        </div>
        <div className={wide ? "flex items-start gap-1" : "flex items-center gap-1"} title={setting.inFile ? undefined : "Default"}>
          <div className={wide ? "min-w-0 flex-1" : "flex min-w-0 flex-1 @min-[30rem]:w-56 @min-[30rem]:flex-none @min-[30rem]:justify-end"}>{input}</div>
          <div className="w-7 shrink-0">
            {setting.inFile && (
              <Button variant="ghost" size="icon-sm" title="Restore default" aria-label={`Restore default for ${label}`} onClick={() => void save("null")}>
                <IconRestore />
              </Button>
            )}
          </div>
        </div>
      </div>
      {problem && <ErrorText className="text-xs">{problem}</ErrorText>}
    </li>
  );
}
