import { useId, useState } from "react";

import { ErrorText, Page, Panel } from "@/components/page";
import { Switch } from "@/components/ui/switch";
import { message } from "@/lib/utils";
import type { Addon } from "./addon";
import { ADDONS, useAddons } from "./useAddons";

/** Settings → Add-ons. */
export function AddonsPage() {
  return (
    <Page title="Add-ons" description="Squad is made for work with code. Add what else you need. Your files stay when you turn something off.">
      <Panel><AddonList /></Panel>
    </Page>
  );
}

/** Every add-on with its switch, also for someone who starts Squad the first time. */
export function AddonList() {
  return <ul className="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.05]">{ADDONS.map((addon) => <Row key={addon.id} addon={addon} />)}</ul>;
}

function Row({ addon }: { addon: Addon }) {
  const { on, turn } = useAddons();
  const id = useId();
  /** The choice on its way to the settings. */
  const [next, setNext] = useState<boolean | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { Icon, name, about } = addon;
  const choose = async (wanted: boolean) => {
    if (!turn || next !== null) return;
    setNext(wanted);
    setProblem(null);
    try {
      await turn(addon, wanted);
    } catch (failure) {
      setProblem(message(failure));
    } finally {
      setNext(null);
    }
  };
  return (
    <li className="py-2.5 first:pt-0 last:pb-0" aria-busy={next !== null}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <span id={`${id}-name`} className="text-sm font-medium">{name}</span>
          <p id={`${id}-about`} className="mt-0.5 max-w-prose text-[13px] leading-relaxed text-pretty text-muted-foreground">{about}</p>
        </div>
        <Switch className="mt-0.5" aria-labelledby={`${id}-name`} aria-describedby={`${id}-about`} disabled={!turn} checked={next ?? on.includes(addon)} onChange={(wanted) => void choose(wanted)} />
      </div>
      {problem && <ErrorText className="mt-1 text-[13px]">{problem}</ErrorText>}
    </li>
  );
}
