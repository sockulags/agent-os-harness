import { createContext } from "react";

/** The thread's own files, for everything in the thread that can name or open one. */
export interface ThreadFiles {
  /** Opens a file beside the thread. */
  open(path: string, line?: number): void;
  /** The path from the thread's folder when the file can be edited here, or null. */
  editable(path: string): string | null;
  list(): Promise<string[]>;
  /** The providers that can be named with @. */
  agents: string[];
}

export const FilesContext = createContext<ThreadFiles | null>(null);
