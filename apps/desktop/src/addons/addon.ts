import type { ComponentType, ReactNode } from "react";

import type { AddonsSettings } from "@/contracts/AddonsSettings";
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
  shows(path: string): boolean;
  File: ComponentType<AddonFileProps>;
  /** Other files that it can make something of. */
  opens(path: string): boolean;
  Open: ComponentType<AddonOpenProps>;
}
