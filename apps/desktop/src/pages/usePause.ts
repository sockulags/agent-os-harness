import { useState } from "react";

export function usePause(id: string, onPause?: (id: string) => Promise<void>) {
  const [pausing, setPausing] = useState(false);
  const [pauseError, setPauseError] = useState("");
  async function pause() {
    if (!onPause) return;
    setPausing(true);
    setPauseError("");
    try {
      await onPause(id);
    } catch (reason) {
      setPauseError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPausing(false);
    }
  }
  return { pause, pausing, pauseError };
}
