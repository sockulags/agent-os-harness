import { type ReactNode, useRef } from "react";

import { cn } from "@/lib/utils";
import { Button } from "./ui/button";

/** A second tap meant for the button that opened this must not confirm it. */
const SETTLE = 500;

/** The last step before something that cannot be taken back. Cancel comes last, under the finger that asked. */
export function Confirm({ label, name, busy = false, size = "xs", variant = "destructive", cancel = "Cancel", onYes, onNo }: {
  label: ReactNode;
  /** What it is about, for a screen reader. */
  name?: string;
  busy?: boolean;
  size?: "xs" | "sm";
  variant?: "destructive" | "default";
  cancel?: string;
  onYes(): void;
  onNo(): void;
}) {
  const since = useRef<number | null>(null);
  return <>
    <Button className={cn(variant === "destructive" && "bg-red-700 text-white hover:bg-red-800 dark:bg-red-700 dark:hover:bg-red-600")} ref={() => { since.current ??= performance.now(); }} size={size} variant={variant} disabled={busy} aria-label={name}
      onClick={(event) => { if (event.detail === 0 || performance.now() - (since.current ?? 0) > SETTLE) onYes(); }}>{label}</Button>
    <Button size={size} variant="ghost" disabled={busy} onClick={onNo}>{cancel}</Button>
  </>;
}
