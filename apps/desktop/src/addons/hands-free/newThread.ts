import type { Api } from "@/api";
import type { Trust } from "@/contracts/Trust";
import { lastLevels, offeredLevel } from "@/pages/lastLevels";
import { carriedTrust, lastSetup } from "@/pages/lastSetup";

/** The permissions that the new-thread form would start with. */
export const newTrust = (defaultTrust: Trust): Trust => carriedTrust(lastSetup(), defaultTrust) ?? defaultTrust;

/** Starts a thread the way the last one was set up. Null when that is no longer offered, so that the user has to choose. */
export async function startThread(api: Api, defaultTrust: Trust, folder: string, text: string): Promise<string | null> {
  const last = lastSetup();
  const offered = (await api.mainAgents(folder)).filter((choice) => choice.installed);
  const choice = last.provider ? offered.find(({ provider }) => provider === last.provider) : offered.find(({ available }) => available);
  if (!choice?.available) return null;
  const model = last.models[choice.provider] || null;
  if (model && !choice.models.some(({ id }) => id === model)) return null;
  return api.startThread(choice.provider, folder, text, { model, thoughtLevel: offeredLevel(choice, lastLevels()), trust: newTrust(defaultTrust) });
}
