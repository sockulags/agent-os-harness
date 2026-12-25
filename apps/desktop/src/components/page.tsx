import type { ComponentProps, ReactNode } from "react";

import { Card } from "@/components/ui/card";
import { PANEL } from "@/lib/glass";
import { cn } from "@/lib/utils";

/** A card raised off the window's glass, for the tables and forms on the app's own pages. */
export function Panel({ className, ...props }: ComponentProps<typeof Card>) {
  return <Card className={cn(PANEL, "min-w-0 rounded-2xl px-4 py-3.5 wrap-anywhere", className)} {...props} />;
}

/** The column every page sits in, with its title and a muted line under it. */
export function Page({ title, description, children, className }: { title?: ReactNode; description?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 pb-6 md:pr-11 md:pl-6", className)}>
      {(title || description) && (
        <header data-page className="flex flex-col gap-1 pb-1">
          {title && <h2 className="font-heading text-xl font-semibold tracking-tight">{title}</h2>}
          {description && <p className="max-w-prose text-sm text-muted-foreground">{description}</p>}
        </header>
      )}
      {children}
    </div>
  );
}

export function ErrorText({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn("text-sm wrap-anywhere text-destructive", className)} role="alert">
      {children}
    </p>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="font-heading text-sm font-medium text-muted-foreground">{children}</h3>;
}

/** A native select in the preset's input look; native so the keyboard and screen readers get the system control. */
export const selectClass =
  "app-select h-8 w-full min-w-0 rounded-2xl border border-transparent bg-input/50 px-2.5 text-sm outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50";

export const fieldClass = "flex flex-col gap-1.5 text-sm font-medium";
