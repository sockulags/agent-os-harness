import { useEffect, useState } from "react";
import { settingsSection, type SettingsSection } from "../components/settings-dialog";
import { read, write } from "./localDraft";

export function useWorkspace(restore: boolean, requested: SettingsSection | null) {
  const [dialog, setDialog] = useState<SettingsSection | null>(() => requested ?? (restore ? settingsSection(read("harness.section")) : null));
  const [compact, setCompact] = useState(() => window.innerWidth < 820);
  const [collapsed, setCollapsed] = useState(() => restore && read("harness.collapsed") === "1");
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    if (!restore) return;
    write("harness.section", dialog ?? "");
    write("harness.collapsed", collapsed ? "1" : "");
  }, [restore, dialog, collapsed]);
  useEffect(() => {
    const resize = () => {
      setCompact(window.innerWidth < 820);
      setDrawer(false);
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const toggleSidebar = () => compact ? setDrawer(value => !value) : setCollapsed(value => !value);
  return { dialog, setDialog, compact, drawer, setDrawer, toggleSidebar,
    sidebarVisible: compact ? drawer : !collapsed };
}
