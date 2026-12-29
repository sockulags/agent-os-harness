import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { Api } from "@/api";
import type { AddonsSettings } from "@/contracts/AddonsSettings";
import type { Addon } from "./addon";
import { handsFree } from "./hands-free";
import { slides } from "./slides";

export const ADDONS: Addon[] = [slides, handsFree];

export interface Addons {
  /** The add-ons that are on. */
  on: Addon[];
  /** Turns one on or off. Without it there is nothing to choose here. */
  turn?(addon: Addon, on: boolean): Promise<void>;
  /** Reads the choice again after something else may have changed it. */
  refresh?(): void;
}

export const AddonsContext = createContext<Addons>({ on: [] });
export const useAddons = () => useContext(AddonsContext);

/** Which add-ons the user has, for everything in the app. */
export function AddonsProvider({ api, children }: { api: Api; children: ReactNode }) {
  const [chosen, setChosen] = useState<AddonsSettings | null>(null);
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = ++asked.current;
    const next = await api.addons?.();
    // Only the last question counts, so a slow answer never takes back a later choice.
    if (next && mine === asked.current) setChosen((now) => JSON.stringify(now) === JSON.stringify(next) ? now : next);
  }, [api]);
  const refresh = useCallback(() => void load().catch(() => undefined), [load]);
  useEffect(() => {
    refresh();
    // The choice may have been made on another of the user's devices.
    window.addEventListener("focus", refresh);
    const stop = api.onReconnect?.(refresh);
    return () => { window.removeEventListener("focus", refresh); stop?.(); };
  }, [api, refresh]);
  const value = useMemo<Addons>(() => ({
    on: ADDONS.filter(({ id }) => chosen?.[id]),
    turn: chosen ? async ({ id, name }, on) => {
      await api.changeSetting(`addons.${id}`, String(on), `${name} turned ${on ? "on" : "off"}`);
      await load();
    } : undefined,
    refresh,
  }), [api, chosen, load, refresh]);
  return <AddonsContext.Provider value={value}>{children}</AddonsContext.Provider>;
}
