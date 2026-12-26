import { IconMinus, IconSquare, IconSquares, IconX } from "@tabler/icons-react";
import { useEffect, useState } from "react";

import { inTauri } from "@/host";
import { cn } from "@/lib/utils";

/** Must match `MAXIMIZE_BUTTON` in the Tauri shell: Windows 11 shows its snap layouts over it. */
const MAXIMIZE_ID = "window-maximize";

type Win = Awaited<ReturnType<typeof currentWindow>>;

async function currentWindow() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

/** Spec 62: minimize, maximize and close, drawn by us because the window has no native frame. */
export function WindowControls({ className }: { className?: string }) {
  const [win, setWin] = useState<Win | null>(null);
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!inTauri()) return;
    let stop: (() => void) | null = null;
    let stopped = false;
    void currentWindow().then(async (found) => {
      setWin(found);
      setMaximized(await found.isMaximized());
      const unlisten = await found.onResized(() => void found.isMaximized().then(setMaximized));
      if (stopped) unlisten();
      else stop = unlisten;
    });
    return () => {
      stopped = true;
      stop?.();
    };
  }, []);
  const button =
    "flex h-12 w-12 items-center justify-center text-foreground/80 transition-colors duration-100 hover:bg-foreground/[0.07] [&.is-hovered]:bg-foreground/[0.07] [&_svg]:size-3.5 [&_svg]:stroke-[1.5]";
  return (
    <div className={cn("flex", className)} role="region" aria-label="Window">
      <button type="button" className={button} aria-label="Minimize" onClick={() => void win?.minimize()}>
        <IconMinus />
      </button>
      <button type="button" id={MAXIMIZE_ID} className={button} aria-label={maximized ? "Restore" : "Maximize"} onClick={() => void win?.toggleMaximize()}>
        {maximized ? <IconSquares className="!size-3.5" /> : <IconSquare className="!size-3" />}
      </button>
      <button type="button" className={cn(button, "hover:bg-red-600 hover:text-white")} aria-label="Close" onClick={() => void win?.close()}>
        <IconX />
      </button>
    </div>
  );
}
