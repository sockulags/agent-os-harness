import { message } from "@/lib/utils";
import { useCallback, useEffect, useRef, useState } from "react";

/** Pauses the thread and its workers; where that is not offered, `stop` ends the turn. */
export function usePause(id: string, onPause: ((id: string) => Promise<void>) | undefined, endTurn: () => Promise<void>) {
  const [pausing, setPausing] = useState(false);
  const [pauseError, setPauseError] = useState("");
  async function pause() {
    if (!onPause) return;
    setPausing(true);
    setPauseError("");
    try {
      await onPause(id);
    } catch (reason) {
      setPauseError(message(reason));
    } finally {
      setPausing(false);
    }
  }
  const latest = useRef<() => Promise<void>>(endTurn);
  useEffect(() => { latest.current = onPause ? pause : endTurn; });
  const stop = useCallback(() => latest.current(), []);
  return { stop, pausing, pauseError };
}
