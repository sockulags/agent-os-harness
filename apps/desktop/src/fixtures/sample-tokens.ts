import type { TokenCount } from "../contracts/TokenCount";
import type { TokenSummary } from "../contracts/TokenSummary";
import { SAMPLE_ROWS } from "./sample-sidebar";
import { SAMPLE_META } from "./sample-thread";

const count = (input: number, output: number, turns: number, rest: Partial<TokenCount> = {}): TokenCount =>
  ({ input, output, turns, unreported: 0, unclear: 0, ...rest });

const title = (id: string) => SAMPLE_ROWS.find((row) => row.meta.id === id)?.meta.title ?? null;

/** A week of turns: two Claude models, Codex, and a deleted thread among the heaviest. */
export const sampleTokens: TokenSummary = {
  providers: [
    { provider: "claude", models: [
      { model: "Opus 5.5", today: count(48_200, 91_400, 14), week: count(412_000, 638_000, 96, { unreported: 2 }) },
      { model: "Sonnet 5.5", today: count(0, 0, 0), week: count(38_600, 71_900, 21) },
    ] },
    { provider: "codex", models: [
      { model: "gpt-5.5-codex", today: count(320_000, 24_800, 9), week: count(2_140_000, 186_000, 58) },
    ] },
    { provider: "gemini", models: [
      { model: null, today: count(0, 0, 1, { unreported: 1 }), week: count(0, 0, 4, { unreported: 4 }) },
    ] },
  ],
  threads: [
    { id: "t5", title: title("t5"), deleted: false, week: count(980_000, 120_000, 37) },
    { id: SAMPLE_META.id, title: SAMPLE_META.title, deleted: false, week: count(610_000, 204_000, 44) },
    { id: "gone", title: null, deleted: true, week: count(402_000, 88_000, 19) },
    { id: "t4", title: title("t4"), deleted: false, week: count(96_000, 51_300, 12) },
  ],
  skipped: 0,
};
