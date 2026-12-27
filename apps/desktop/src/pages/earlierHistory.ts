import { createContext, useContext, useEffect } from "react";
import type { ThreadItem } from "@/contracts/ThreadItem";
import { missing, type Opening } from "@/threadUpdates";
import { read } from "./localDraft";

/** Loads the open thread's items from this row on, of the main transcript or of a worker. */
export const EarlierHistory = createContext<(from: number, worker?: string) => void>(() => {});

/** Loads the whole transcript while something on the page needs all of it. True until it is here. */
export function useWhole(items: ThreadItem[], needed: boolean, worker?: string) {
  const load = useContext(EarlierHistory);
  const left = needed ? missing(items) : 0;
  useEffect(() => { if (left) load(0, worker); }, [left, load, worker]);
  return left > 0;
}

/** What `useHistoryWindow` draws first: the saved position, or the first item since the last visit. */
export function savedOpening(thread: string): Opening {
  const key = "harness.thread." + thread;
  const saved = Number(read(key + ".first"));
  return {
    since: read(key + ".seen") || null,
    held: read(key + ".top") ? Number.isSafeInteger(saved) && saved > 0 ? saved : 0 : null,
  };
}
