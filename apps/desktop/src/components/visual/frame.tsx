import type { ReactNode, Ref } from "react";
import { IconArrowsHorizontal } from "@tabler/icons-react";
import { VisualPin } from "../visual-pin";
import { cn } from "@/lib/utils";

export const SURFACE = "bg-white/70 ring-1 ring-black/[0.07] dark:bg-white/[0.04] dark:ring-white/[0.1]";
export const STAGE = "relative touch-pan-y cursor-ew-resize overflow-hidden rounded-xl select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** What every part has: the conclusion, the surface, and the pin beside it. */
export function PartFrame({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <VisualPin title={title}>{(pin) => (
      <figure className="visual-inline @container relative min-w-0" aria-label={title}>
        <p className="mb-2 text-[0.9375rem] font-semibold leading-relaxed text-pretty">{title}</p>
        <div className="min-w-0">{children}</div>
        <div className="visual-actions">{actions}{pin}</div>
      </figure>
    )}</VisualPin>
  );
}

/** The handle, moved by its transform alone. */
export function Handle({ ref, line, className }: { ref: Ref<HTMLDivElement>; line?: boolean; className: string }) {
  return (
    <div ref={ref} aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-0 will-change-transform">
      {line && <span className="absolute inset-y-0 -left-px w-0.5 bg-primary" />}
      <span className={cn("absolute -left-[1.125rem] grid size-9 place-items-center rounded-full bg-primary text-primary-foreground shadow-[0_2px_8px_rgb(0_0_0/0.28)]", className)}>
        <IconArrowsHorizontal className="size-5" />
      </span>
    </div>
  );
}
