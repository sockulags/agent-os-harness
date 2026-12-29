import type { ComponentType, ReactNode } from "react";

import type { AddonsSettings } from "@/contracts/AddonsSettings";
import type { Api } from "@/api";
import type { ThreadRow } from "@/contracts/ThreadRow";
import type { Trust } from "@/contracts/Trust";
import type { FileBuffer, FilesApi } from "@/files/buffer";
import type { FilePaneProps } from "@/files/FilePane";

export interface AddonFileProps extends FilePaneProps {
  buffer: FileBuffer;
  line?: number;
  /** The place for buttons in the panel's header. */
  tools: HTMLElement | null;
  /** The same file as text, for an add-on that lets the user see it. */
  text: ReactNode;
}

export interface AddonOpenProps {
  thread: string;
  path: string;
  /** The whole path, when the thread shows the file and another app may open it. */
  shown?: string;
  api: FilesApi;
  /** Goes on to a file that stands in the folder, with something to say above it. */
  done(path: string, note?: (close: () => void) => ReactNode): void;
}

/** What a panel beside the work knows and can do. */
export interface AddonPanelProps {
  /** The user has pressed its button in the thread list, maybe before its code had loaded. */
  called: boolean;
  /** Takes the press, so that it counts once. */
  onCalled(): void;
  api: Api;
  rows: ThreadRow[];
  openId: string | null;
  /** Project folders of earlier threads, newest first. */
  folders: string[];
  /** Names that speech should spell right. */
  names: string[];
  defaultTrust: Trust;
  /** False in previews, which start the same every time. */
  restore: boolean;
  compact: boolean;
  /** The window's buttons lie over its top. */
  inset: boolean;
  open(thread: string): void;
  send(thread: string, text: string): Promise<void>;
  answer(thread: string, card: string, answer: string): Promise<void>;
  /** Puts text in the new-thread form, with a folder if there is one. False while the form is busy. */
  compose(text: string, folder: string | null): Promise<boolean>;
  /** The threads are not what `rows` says any longer. */
  changed(): Promise<void>;
  onShow(): void;
}

/**
 * What the user can add to the work with code. The rest of the app reaches an add-on only through
 * this, and it is not there when the add-on is off. What it brings to the agents is in
 * `crates/core/src/addons`.
 */
export interface Addon {
  id: keyof AddonsSettings;
  name: string;
  about: string;
  Icon: ComponentType<{ className?: string }>;
  /** The text files that it shows in its own way beside the thread. */
  file?: { shows(path: string): boolean; File: ComponentType<AddonFileProps> };
  /** Other files that it can make something of. */
  opener?: { opens(path: string): boolean; Open: ComponentType<AddonOpenProps> };
  /** Something beside whatever is on screen, with a button in the thread list. It is there while the add-on is on, and decides itself when it shows. */
  panel?: { Panel: ComponentType<AddonPanelProps>; keys: [keys: string, does: string][] };
}
