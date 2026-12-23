import type { Api } from "../api";

interface Held { name: string; release(): void }
interface Hold { started: number; released: number; ready: Held[]; next(): string | null }

declare global {
  interface Window { previewHold?: Hold }
}

/** `?hold` keeps every answer until a script lets it go, so a test sees what each late answer moves. */
export function holdAnswers(api: Api): Api {
  const hold: Hold = window.previewHold = {
    started: 0,
    released: 0,
    ready: [],
    next() {
      const first = hold.ready.shift();
      if (first) hold.released++;
      first?.release();
      return first?.name ?? null;
    },
  };
  const wrap = <T extends object>(source: T, path: string): T => Object.fromEntries(
    Object.entries(source).map(([key, value]: [string, unknown]) => {
      const name = path + key;
      if (typeof value === "object" && value !== null) return [key, wrap(value, name + ".")];
      if (typeof value !== "function") return [key, value];
      return [key, (...args: unknown[]) => {
        const result: unknown = value.apply(source, args);
        if (!(result instanceof Promise)) return result;
        hold.started++;
        const kept = () => new Promise<void>(release => hold.ready.push({ name, release }));
        return result.then(
          async (answer: unknown) => { await kept(); return answer; },
          async (failure: unknown) => { await kept(); throw failure; },
        );
      }];
    }),
  ) as T;
  return wrap(api, "");
}
