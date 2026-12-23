import { IconBell, IconBooks, IconClockPlay, IconShieldCheck, IconCpu, IconDeviceMobile, IconPlugConnected, IconSettings, IconX } from "@tabler/icons-react";
import { type ReactNode, useRef } from "react";

import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export type SettingsSection = "settings" | "providers" | "skills" | "permissions" | "automations" | "phone" | "notifications" | "system";

/** The section by its name, also by the names three of them had before they were joined. */
export function settingsSection(name: string | null): SettingsSection | null {
  if (name === "preferences") return "settings";
  if (name === "resources" || name === "storage") return "system";
  return SECTIONS.find((section) => section.id === name)?.id ?? null;
}

const SECTIONS: { id: SettingsSection; label: string; icon: ReactNode }[] = [
  { id: "settings", label: "General", icon: <IconSettings /> },
  { id: "providers", label: "Providers", icon: <IconPlugConnected /> },
  { id: "skills", label: "Skills", icon: <IconBooks /> },
  { id: "permissions", label: "Permissions", icon: <IconShieldCheck /> },
  { id: "automations", label: "Automation", icon: <IconClockPlay /> },
  { id: "phone", label: "Phone", icon: <IconDeviceMobile /> },
  { id: "notifications", label: "Notifications", icon: <IconBell /> },
  { id: "system", label: "System", icon: <IconCpu /> },
];

interface Props {
  section: SettingsSection | null;
  onSection(section: SettingsSection): void;
  onClose(): void;
  /** Phone access is set up on the computer only. */
  phone: boolean;
  /** Each phone turns on its own notifications. */
  notifications: boolean;
  children: ReactNode;
}

// Spec 62: the dialog is a raised sheet of the same glass, a shade lighter than the window, not a dark slab.
/** Spec 64: Providers, Resources and Settings in one dialog over the open thread, with a small menu of its own. */
export function SettingsDialog({ section, onSection, onClose, phone, notifications, children }: Props) {
  // Focus starts on the section itself, so no menu item wears a focus ring when the dialog opens.
  const body = useRef<HTMLDivElement>(null);
  return (
    <Dialog open={section !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        initialFocus={body}
        className={cn(
          "grid h-[min(46rem,calc(100vh-4rem))] w-[min(72rem,calc(100vw-4rem))] grid-cols-[11rem_minmax(0,1fr)] max-md:size-[calc(100%-1rem)] max-md:grid-cols-1 max-md:grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-2xl text-foreground",
          // Lucas: exactly the window's tone and soft light, with no lift of its own; only the edge
          // and the shadow set it apart.
          "bg-stone-50/78 bg-[radial-gradient(60rem_40rem_at_0%_0%,rgb(13_148_136/0.16),transparent_70%),radial-gradient(40rem_36rem_at_100%_45%,rgb(245_158_11/0.045),transparent_70%)] shadow-[inset_0_1px_0_rgb(255_255_255/1),0_0_0_1px_rgb(0_0_0/0.08),0_24px_60px_-20px_rgb(0_0_0/0.35)] backdrop-blur-2xl backdrop-saturate-150",
          "dark:bg-stone-950/80 dark:bg-[radial-gradient(60rem_40rem_at_0%_0%,rgb(45_212_191/0.14),transparent_70%),radial-gradient(40rem_36rem_at_100%_45%,rgb(245_158_11/0.035),transparent_70%)] dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_0_0_1px_rgb(255_255_255/0.07),0_24px_60px_-20px_rgb(0_0_0/0.8)]",
        )}
      >
        <nav aria-label="Settings sections" className="flex flex-col gap-1 border-r border-black/[0.06] p-2.5 md:pt-4 max-md:grid max-md:pr-11 max-md:grid-cols-3 max-md:border-r-0 max-md:border-b max-sm:grid-cols-2 dark:border-white/[0.06]">
          <DialogTitle className="sr-only">Settings</DialogTitle>
          {SECTIONS.filter(({ id }) => (phone || id !== "phone") && (notifications || id !== "notifications")).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={section === item.id}
              onClick={() => onSection(item.id)}
              className="flex items-center gap-2 rounded-lg px-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/40 py-2 text-sm text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground aria-[current=true]:bg-teal-700/10 aria-[current=true]:font-medium aria-[current=true]:text-teal-900 dark:aria-[current=true]:bg-teal-300/10 dark:aria-[current=true]:text-teal-200 [&_svg]:size-4"
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </nav>
        <div className="flex min-h-0 min-w-0 flex-col">
          <DialogClose
            aria-label="Close settings"
            title="Close (Esc)"
            className="absolute top-3 right-2 z-10 flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <IconX className="size-4" />
          </DialogClose>
          <div ref={body} tabIndex={-1} className="thin-scrollbar min-h-0 flex-1 overflow-y-auto pt-4 outline-none">{children}</div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
