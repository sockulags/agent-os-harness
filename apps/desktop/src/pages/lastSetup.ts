import type { Trust } from "../contracts/Trust";
import { read, write } from "./localDraft";

const KEY = "harness.new.setup";

interface Setup {
  provider: string | null;
  /** The model picked for each provider. */
  models: Record<string, string>;
  /** Null follows the settings. */
  trust: Trust | null;
  /** The default in the settings when `trust` was picked. */
  from: Trust | null;
}

const NONE: Setup = { provider: null, models: {}, trust: null, from: null };

/** What the last new thread was set up with. The effort is remembered for itself, since threads share it. */
export function lastSetup(): Setup {
  try {
    const saved: Partial<Setup> | null = JSON.parse(read(KEY) || "null");
    if (!saved || typeof saved !== "object") return NONE;
    return {
      provider: typeof saved.provider === "string" ? saved.provider : null,
      models: Object.fromEntries(Object.entries(saved.models ?? {}).filter((entry) => typeof entry[1] === "string")),
      trust: saved.trust === "ask" || saved.trust === "standard" ? saved.trust : null,
      from: saved.from ?? null,
    };
  } catch {
    return NONE;
  }
}

/** The remembered permissions, unless the settings have a newer choice. */
export const carriedTrust = ({ trust, from }: Setup, defaultTrust: Trust) => from === defaultTrust ? trust : null;

/** "Full" is chosen for one thread at a time, and never carried over to the next. */
export function rememberSetup(change: Partial<Setup>) {
  const setup = { ...lastSetup(), ...change };
  write(KEY, JSON.stringify({ ...setup, trust: setup.trust === "full" ? null : setup.trust }));
}
