import type { Api } from "../api";
import type { SkillInfo } from "../contracts/SkillInfo";
import present from "../../../../crates/core/src/skills/present/SKILL.md?raw";
import proof from "../../../../crates/core/src/skills/proof/SKILL.md?raw";

const builtin = { present, proof };
const rows: SkillInfo[] = Object.entries(builtin).map(([name, text]) => (
  {
    id: "global:" + name,
    name,
    source: "Built-in",
    description: text.split("description: ")[1]!.split("\n")[0]!,
    versions: 1,
    enabled: true,
    draft: false,
    github: null,
  }));
const history = new Map<string, string[]>(Object.entries(builtin).map(([name, text]) => ["global:" + name, [text]]));
export const previewSkills: Pick<Api, "skills" | "readSkill" | "changeSkill"> = {
  skills: async () => rows.map((r) => ({ ...r })),
  readSkill: async (_p, _a, id, v) => history.get(id)?.[(v ?? history.get(id)?.length ?? 1) - 1] ?? "",
  changeSkill: async (change) => {
    if (change.action === "enable") {
      const row = rows.find((r) => r.id === change.id);
      if (row) row.enabled = change.enabled;
      return;
    }
    if (change.action === "install") throw new Error("Open the desktop app to install from GitHub.");
    if (change.action === "discard") return;
    const id = "global:" + change.name;
    const versions = history.get(id) ?? [];
    const text = change.action === "restore" ? versions[change.version - 1]! : change.markdown;
    const description = text.match(/^description: (.+)$/m)?.[1];
    if (!change.name || !description) throw new Error("Include a name and description.");
    versions.push(text);
    history.set(id, versions);
    const next = {
      id,
      name: change.name,
      description,
      source: "Harness",
      enabled: true,
      versions: versions.length,
      draft: false,
      github: null,
    };
    const row = rows.find((r) => r.id === id);
    if (row) Object.assign(row, next);
    else rows.push(next);
  },
};
