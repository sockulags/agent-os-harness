import type { CapabilityMatrix } from "./contracts/CapabilityMatrix";

/** What the UI needs from the Rust core. Tests and the browser preview pass their own. */
export interface Api {
  appVersion(): Promise<string>;
  probeMatrix(): Promise<CapabilityMatrix | null>;
  themeOverride(): Promise<unknown>;
}

export function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const tauriApi: Api = {
  async appVersion() {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string>("app_version");
  },
  async probeMatrix() {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<CapabilityMatrix | null>("probe_matrix");
  },
  async themeOverride() {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<unknown>("theme_override");
  },
};
