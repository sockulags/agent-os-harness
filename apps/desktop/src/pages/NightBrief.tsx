import { useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

const prefix = /^\s*(?:\/night(?=\s|$)(?:\s+(?:until|till)\s+(\d\d:\d\d))?(?:\s+--reserve=(\d+)%?)?|nattarbete:|jag går och lägger mig\.|i'm going to bed\.)\s*/i;

function parse(text: string) {
  const match = prefix.exec(text);
  if (!match) return null;
  const body = text.slice(match[0].length).trim();
  const outcome = /(?:^|\n)(?:Deliverable|Slutmål):\s*([^\n]+)$/i.exec(body);
  return {
    task: outcome ? body.slice(0, outcome.index).trim() : body,
    end: outcome?.[1] ?? "",
    time: match[1] ?? "",
    reserve: match[2] ?? "",
  };
}

export function useNightBrief(text: string, send: (text: string, alternate: boolean) => void) {
  const [plan, setPlan] = useState<ReturnType<typeof parse>>(null);
  function submit(alternate = false) {
    const next = parse(text);
    if (!next) return send(text.trim(), alternate);
    setPlan(next);
  }
  const done = plan?.end.trim();
  const reserve = Number(plan?.reserve);
  const valid = plan && plan.task.trim() && done &&
    (!plan.reserve || (Number.isInteger(reserve) && reserve >= 1 && reserve <= 99));
  function approve() {
    if (!plan || !valid) return;
    const time = plan.time ? " until " + plan.time : "";
    const limit = reserve ? " --reserve=" + reserve + "%" : "";
    const end = done === "As described" ? "" : "\nDeliverable: " + done;
    send("/night" + time + limit + "\n" + plan.task.trim() + end, false);
    setPlan(null);
  }
  const input = "w-full rounded-lg border bg-transparent px-3 py-2 text-sm text-foreground";
  const dialog = plan && (
    <Dialog open onOpenChange={open => { if (!open) setPlan(null); }}>
      <DialogContent className="flex max-h-[88vh] w-[min(30rem,94vw)] flex-col gap-4 overflow-auto rounded-2xl border bg-popover p-5 text-sm shadow-xl">
        <DialogTitle className="font-semibold">Night assignment</DialogTitle>
        <label className="grid gap-1.5">Task
          <textarea className={input} rows={4} value={plan.task}
            onChange={e => setPlan({ ...plan, task: e.target.value })} />
        </label>
        <label className="grid gap-1.5">What should be ready?
          <input className={input} placeholder="Describe the result" value={plan.end}
            onChange={e => setPlan({ ...plan, end: e.target.value })} />
        </label>
        {!done && <div className="-mt-2 flex flex-wrap gap-1">
          {["As described", "Test results", "Local changes ready for review"].map(end =>
            <Button type="button" size="xs" variant="outline" key={end} onClick={() => setPlan({ ...plan, end })}>{end}</Button>)}
        </div>}
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1.5">Pause at
            <input type="time" className={input} value={plan.time} onChange={e => setPlan({ ...plan, time: e.target.value })} />
          </label>
          <label className="grid gap-1.5">Keep quota (%)
            <input type="number" min="1" max="99" placeholder="Optional" className={input} value={plan.reserve}
              onChange={e => setPlan({ ...plan, reserve: e.target.value })} />
          </label>
        </div>
        {plan.reserve && <p className="text-xs text-muted-foreground">Checked before each request. If quota is unknown, work pauses. A request can use more than the reserve.</p>}
        <footer className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => setPlan(null)}>Cancel</Button>
          <Button type="button" disabled={!valid} onClick={approve}>Approve assignment</Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
  return { submit, dialog };
}
