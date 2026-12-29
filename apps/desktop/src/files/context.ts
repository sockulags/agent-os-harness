import { createContext } from "react";

/** The thread's own files, for everything in the thread that can name or open one. */
export interface ThreadFiles {
  /** Opens a file beside the thread. `shown` is its whole path when the thread shows it, for other apps. */
  open(path: string, line?: number, shown?: string): void;
  /** The path from the thread's folder when the file opens here, or null. */
  editable(path: string): string | null;
  /** An add-on shows this file in its own way. */
  special(path: string): boolean;
  list(): Promise<string[]>;
  /** The providers that can be named with @. */
  agents: string[];
}

export const FilesContext = createContext<ThreadFiles | null>(null);
