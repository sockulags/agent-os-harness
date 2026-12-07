import type { Api } from "./api";
import { SAMPLE_MATRIX } from "./sample-matrix";

/** Used by `pnpm dev` in a plain browser, where there is no Rust core. */
export const previewApi: Api = {
  appVersion: async () => "0.0.1-preview",
  probeMatrix: async () => (new URLSearchParams(window.location.search).has("empty") ? null : SAMPLE_MATRIX),
  themeOverride: async () => null,
};
