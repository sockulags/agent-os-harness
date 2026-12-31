import type { LargeSpeech } from "@/contracts/LargeSpeech";
import type { LargeSpeechStep } from "@/contracts/LargeSpeechStep";
import { message } from "@/lib/utils";

export interface LargeSpeechState { state: LargeSpeech | null; step: LargeSpeechStep | null; error: string }

/** Lives as long as the window, so the installation goes on with the settings closed. */
export function largeSpeech(look: () => Promise<LargeSpeech>, fetch: (tell: (step: LargeSpeechStep) => void) => Promise<void>) {
  let now: LargeSpeechState = { state: null, step: null, error: "" };
  let running = false;
  const listeners = new Set<() => void>();
  const set = (change: Partial<LargeSpeechState>) => {
    now = { ...now, ...change };
    for (const listener of listeners) listener();
  };
  const check = async () => {
    const state = await look();
    set({ state });
    return state;
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => now,
    check,
    async install() {
      if (running) return;
      running = true;
      set({ step: { kind: "engine", percent: 0 }, error: "" });
      try {
        await fetch(step => { if (running) set({ step }); });
        await check();
      } catch (failure) {
        set({ error: message(failure) });
      } finally {
        running = false;
        set({ step: null });
      }
    },
  };
}

export type LargeSpeechApi = ReturnType<typeof largeSpeech>;
