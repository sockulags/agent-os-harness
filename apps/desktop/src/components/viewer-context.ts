import { createContext, useContext } from "react";
import type { ViewerContent } from "../contracts/ViewerContent";

// Browser previews have no OS window host. They keep the in-page viewer.
export const OpenViewer = createContext<((title: string, content: ViewerContent) => Promise<void>) | null>(null);
export const InViewer = createContext(false);

export function useViewer() {
  const open = useContext(OpenViewer);
  return (title: string, content: ViewerContent, fallback: () => void) => {
    if (open) void open(title, content).catch(fallback);
    else fallback();
  };
}
