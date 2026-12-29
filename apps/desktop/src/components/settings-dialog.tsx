import { IconBell, IconBooks, IconChevronDown, IconClockPlay, IconShieldCheck, IconCpu, IconDatabase, IconDeviceMobile, IconPlugConnected, IconPuzzle, IconSettings, IconX } from "@tabler/icons-react";
import { type ReactNode, useRef } from "react";

import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { WINDOW } from "@/lib/glass";
import { cn } from "@/lib/utils";

export type SettingsSection = "settings" | "providers" | "skills" | "addons" | "permissions" | "automations" | "phone" | "notifications" | "activity" | "system";

/** The section by its name, also by the names three of them had before they were joined. */
export function settingsSection(name: string | null): SettingsSection | null {
  if (name === "preferences") return "settings";
  if (name === "resources") return "activity";
  if (name === "storage") return "system";
  return SECTIONS.find((section) => section.id === name)?.id ?? null;
}

const SECTIONS: { id: SettingsSection; label: string; icon: ReactNode }[] = [
  { id: "settings", label: "General", icon: <IconSettings /> },
  { id: "providers", label: "Providers", icon: <IconPlugConnected /> },
  { id: "skills", label: "Skills", icon: <IconBooks /> },
  { id: "addons", label: "Add-ons", icon: <IconPuzzle /> },
  { id: "permissions", label: "Permissions", icon: <IconShieldCheck /> },
  { id: "automations", label: "Automation", icon: <IconClockPlay /> },
  { id: "phone", label: "Phone", icon: <IconDeviceMobile /> },
  { id: "notifications", label: "Notifications", icon: <IconBell /> },
  { id: "activity", label: "Activity", icon: <IconCpu /> },
  { id: "system", label: "Storage", icon: <IconDatabase /> },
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
  const shown = SECTIONS.filter(({ id }) => (phone || id !== "phone") && (notifications || id !== "notifications"));
  return (
    <Dialog open={section !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        initialFocus={body}
        className={cn(
          "grid h-[min(46rem,calc(100vh-4rem))] w-[min(72rem,calc(100vw-4rem))] grid-cols-[11rem_minmax(0,1fr)] max-md:size-full max-md:rounded-none max-md:shadow-none max-md:grid-cols-1 max-md:grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-2xl text-foreground",
          WINDOW,
          "max-md:bg-popover max-md:dark:bg-popover",
        )}
      >
        <nav aria-label="Settings sections" className="flex flex-col gap-1 border-r border-black/[0.06] p-2.5 md:pt-4 max-md:hidden dark:border-white/[0.06]">
          <DialogTitle className="sr-only">Settings</DialogTitle>
          {shown.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={section === item.id}
              onClick={() => onSection(item.id)}
              className="flex items-center gap-2 rounded-lg px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40 py-2 text-sm text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground aria-[current=true]:bg-teal-700/10 aria-[current=true]:font-medium aria-[current=true]:text-teal-900 dark:aria-[current=true]:bg-teal-300/10 dark:aria-[current=true]:text-teal-200 [&_svg]:size-4"
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </nav>
        {/* On a phone the page's name is the menu too, so the pages under it need no title of their own. */}
        <label className="relative mt-2 mr-14 ml-2 flex min-h-11 w-fit items-center gap-1.5 rounded-xl px-2 font-heading text-xl font-semibold focus-within:ring-2 focus-within:ring-ring/40 md:hidden">
          <span aria-hidden>{shown.find(({ id }) => id === section)?.label}</span>
          <IconChevronDown className="size-5 text-muted-foreground" aria-hidden />
          <select aria-label="Settings page" value={section ?? "settings"} onChange={(event) => { const next = settingsSection(event.target.value); if (next) onSection(next); }}
            className="absolute inset-0 size-full cursor-pointer text-base opacity-0">
            {shown.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <div className="flex min-h-0 min-w-0 flex-col">
          {/* The page's name stands still over what scrolls, so the page itself only says it to a screen reader. */}
          <div className="md:flex md:shrink-0 md:items-center md:justify-between md:py-3 md:pr-3 md:pl-6">
            <span aria-hidden className="font-heading text-xl font-semibold tracking-tight max-md:hidden">{shown.find(({ id }) => id === section)?.label}</span>
            <DialogClose
              aria-label="Close settings"
              title="Close (Esc)"
              className="flex size-7 max-md:absolute max-md:top-2 max-md:right-2 max-md:z-10 max-md:size-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <IconX className="size-4" />
            </DialogClose>
          </div>
          <div ref={body} tabIndex={-1} className={cn("relative min-h-0 flex-1 overflow-y-auto pt-1 outline-none max-md:pt-2", section === "system" ? "[&>:not(:first-child)_[data-page]>h2]:text-base [&>:first-child_[data-page]]:sr-only" : "[&_[data-page]>h2]:sr-only [&_[data-page]:not(:has(p))]:sr-only")}>{children}</div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
