import { useEffect, useEffectEvent, useState } from "react";
import { IconX } from "@tabler/icons-react";

import type { ThreadRow } from "../contracts/ThreadRow";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle, useDialogMount } from "./ui/dialog";
import { sidebarOrder } from "./sidebar";

const KEYS: { group: string; rows: [keys: string, does: string][] }[] = [
  { group: "Anywhere", rows: [
    ["Ctrl+N", "New thread"],
    ["Ctrl+K", "Search threads"],
    ["Ctrl+B", "Show or hide the thread list"],
    ["Ctrl+J", "Think aloud"],
    ["Ctrl+Shift+J", "Turn the microphone on or off"],
    ["Ctrl+,", "Settings"],
    ["Ctrl+/", "This list"],
  ] },
  { group: "Threads", rows: [
    ["Alt+↑", "Previous thread"],
    ["Alt+↓", "Next thread"],
    ["Ctrl+F", "Find in this thread"],
    ["Alt+1–9", "Answer the question with that option"],
    ["1–9", "The same, when you are not writing"],
  ] },
  { group: "Writing", rows: [
    ["Enter", "Send"],
    ["Shift+Enter", "New line"],
    ["Ctrl+Enter", "While a turn runs: send the other way, now or after it"],
    ["↑", "In an empty box: your last message"],
    ["Ctrl+D", "Dictate, when it is on in Settings"],
    ["/", "Skills, anywhere in the text"],
  ] },
];

interface Options {
  rows: ThreadRow[];
  current: string | null;
  sidebarVisible: boolean;
  toggleSidebar(): void;
  think?(): void;
  listen?(): void;
  open(page: { kind: "new" } | { kind: "settings" } | { kind: "thread"; id: string }): void;
}

/** The keys that work wherever the focus is. */
export function useShortcuts({ rows, current, sidebarVisible, toggleSidebar, think, listen, open }: Options) {
  const [listed, setListed] = useState(false);
  const [searching, setSearching] = useState(0);
  // The field is not there until a hidden thread list has come back.
  useEffect(() => {
    if (searching && sidebarVisible) document.getElementById("thread-search")?.focus();
  }, [searching, sidebarVisible]);
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const dialog = document.querySelector('[role="dialog"],dialog:modal');
    const command = (event.ctrlKey || event.metaKey) && !event.altKey;
    const key = event.key.toLowerCase();
    // On several keyboards / is Shift+7, so Shift does not matter for it.
    if (command && key === "/") {
      event.preventDefault();
      if (listed) setListed(false);
      else if (!dialog) setListed(true);
    } else if (command && event.shiftKey && key === "j" && listen && !dialog) {
      event.preventDefault();
      listen();
    } else if (event.shiftKey) return;
    else if (command && key === "n") {
      event.preventDefault();
      setListed(false);
      open({ kind: "new" });
    } else if (command && key === ",") {
      event.preventDefault();
      setListed(false);
      open({ kind: "settings" });
    } else if (dialog) return;
    else if (command && key === "b") {
      event.preventDefault();
      toggleSidebar();
    } else if (command && key === "j" && think) {
      event.preventDefault();
      think();
    } else if (command && key === "k") {
      event.preventDefault();
      if (!sidebarVisible) toggleSidebar();
      setSearching((count) => count + 1);
    } else if (event.altKey && !event.ctrlKey && !event.metaKey && (key === "arrowup" || key === "arrowdown")) {
      const ids = sidebarOrder(rows).map((row) => row.meta.id);
      if (!ids.length) return;
      event.preventDefault();
      const at = current === null ? -1 : ids.indexOf(current);
      const step = key === "arrowdown" ? 1 : -1;
      const next = ids[at < 0 ? (step > 0 ? 0 : ids.length - 1) : (at + step + ids.length) % ids.length];
      if (next && next !== current) open({ kind: "thread", id: next });
    }
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
  return { listed, setListed };
}

export function ShortcutList({ open, onOpenChange }: { open: boolean; onOpenChange(open: boolean): void }) {
  if (!useDialogMount(open)) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] w-[min(34rem,94vw)] flex-col overflow-y-auto rounded-2xl border bg-popover p-5 text-popover-foreground shadow-xl">
        <div className="mb-2 flex items-center justify-between">
          <DialogTitle className="text-base font-semibold">Keyboard shortcuts</DialogTitle>
          <DialogClose aria-label="Close shortcuts" render={<Button size="icon-sm" variant="ghost" />}><IconX /></DialogClose>
        </div>
        {KEYS.map(({ group, rows }) => (
          <section key={group} aria-label={group} className="border-t py-3 first-of-type:border-t-0">
            <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{group}</h3>
            <dl className="grid grid-cols-[8.5rem_1fr] items-baseline gap-x-4 gap-y-1.5 text-sm">
              {rows.map(([keys, does]) => (
                <div key={keys} className="contents">
                  <dt><kbd className="rounded-md border bg-muted/60 px-1.5 py-0.5 font-sans text-xs">{keys}</kbd></dt>
                  <dd>{does}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </DialogContent>
    </Dialog>
  );
}
