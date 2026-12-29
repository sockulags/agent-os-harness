import { useEffect, useEffectEvent, useLayoutEffect, useState } from "react";

import { read, write } from "@/pages/localDraft";
import type { AddonPanelProps } from "../addon";
import { newTrust, startThread } from "./newThread";
import { Panel, useListening } from "./Panel";
import { ThinkStore, type ThinkDeps } from "./store";

const OPEN = "harness.think.open";

export function useThinkStore(deps: ThinkDeps): ThinkStore {
  const [store] = useState(() => new ThinkStore());
  useLayoutEffect(() => { store.deps = deps; });
  useEffect(() => () => store.dispose(), [store]);
  return store;
}

/** Listens beside whatever is on screen. It is there while the add-on is on, also when its panel is closed. */
export default function HandsFree({ called, api, rows, openId, folders, names, defaultTrust, restore, compact, inset, ...app }: AddonPanelProps) {
  const [open, setOpen] = useState(() => restore && read(OPEN) === "1");
  const calls = api.files?.addons.handsFree;
  const store = useThinkStore({
    rows, openId, folders,
    ask: (text, context) => calls ? calls.hear(text, context) : Promise.reject(new Error("Hands-free is unavailable.")),
    forget: async () => calls?.forget(),
    search: async words => await api.searchThreads?.(words) ?? [],
    open: app.open, compose: app.compose, send: app.send, answer: app.answer,
    newTrust: () => newTrust(defaultTrust),
    start: async (folder, text) => {
      const id = await startThread(api, defaultTrust, folder, text);
      if (id) await app.changed();
      return id;
    },
  });
  const microphone = useListening(store, api.speech ?? null, names);
  const show = (shown: boolean) => {
    setOpen(shown);
    if (shown) app.onShow();
    write(OPEN, shown ? "1" : "");
  };
  // From elsewhere the key brings the field into focus; there it closes the panel.
  const toggle = useEffectEvent(() => {
    const field = document.getElementById("think-field");
    if (field && document.activeElement !== field) field.focus();
    else show(!open);
  });
  const answerCall = useEffectEvent(() => {
    app.onCalled();
    toggle();
  });
  useEffect(() => { if (called) answerCall(); }, [called]);
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "j") return;
    if (document.querySelector('[role="dialog"],dialog:modal') || (event.shiftKey && !microphone)) return;
    event.preventDefault();
    if (!event.shiftKey) return toggle();
    show(true);
    microphone?.toggle();
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
  return open && <Panel store={store} microphone={microphone} rows={rows} compact={compact} inset={inset} onClose={() => show(false)} />;
}
