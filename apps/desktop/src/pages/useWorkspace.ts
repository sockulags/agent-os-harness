import { useEffect, useState } from "react";
import type { MissionView } from "../components/mission-control";
import type { SettingsSection } from "../components/settings-dialog";
import { read, write } from "./localDraft";

function savedSection(restore: boolean) {
  const section = restore ? read("harness.section") : "";
  switch (section) {
    case "permissions": case "skills": case "settings": case "preferences": case "resources": case "providers":
      return { settings: section as SettingsSection, mission: null };
    case "inbox": case "overview":
      return { settings: null, mission: section as MissionView };
    default:
      return { settings: null, mission: null };
  }
}

export function useWorkspace(restore: boolean, requested: SettingsSection | null) {
  const [initial] = useState(() => savedSection(restore && !requested));
  const [mission, setMission] = useState<MissionView | null>(initial.mission);
  const [dialog, setDialog] = useState<SettingsSection | null>(requested ?? initial.settings);
  const [compact, setCompact] = useState(() => window.innerWidth < 820);
  const [collapsed, setCollapsed] = useState(() => restore && read("harness.collapsed") === "1");
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    if (!restore) return;
    write("harness.section", dialog ?? mission ?? "");
    write("harness.collapsed", collapsed ? "1" : "");
  }, [restore, dialog, mission, collapsed]);
  useEffect(() => {
    const resize = () => {
      setCompact(window.innerWidth < 820);
      setDrawer(false);
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const toggleSidebar = () => compact ? setDrawer(value => !value) : setCollapsed(value => !value);
  return { mission, setMission, dialog, setDialog, compact, drawer, setDrawer, toggleSidebar,
    sidebarVisible: compact ? drawer : !collapsed };
}
