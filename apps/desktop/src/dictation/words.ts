import { baseName } from "@/lib/utils";
import { read } from "@/pages/localDraft";

export interface WordScope { key: string; name: string }

export function wordScope(path?: string | null, project?: string, name?: string): WordScope | null {
  const prefix = "squad.dictation.";
  if (project) return { key: prefix + "project." + project, name: name ?? "" };
  if (!path) return null;
  const folder = path.replace(/[\\/]+$/, "");
  const id = /^(?:[a-z]:|\\\\)/i.test(folder) ? folder.replaceAll("\\", "/").toLowerCase() : folder;
  return { key: prefix + "folder." + id, name: baseName(path) };
}

const clean = (s: string) => s.trim().replace(/\s+/gu, " ");
const rows = (text: string) => text.split(/\r?\n/).map(clean).filter(Boolean);
function forms(row: string) {
  const split = row.indexOf("=");
  if (split < 0) return [row];
  return [row.slice(0, split), ...row.slice(split + 1).split(",")].map(clean);
}

export function wordError(text: string) {
  const list = rows(text);
  if (list.length > 30) return "Keep up to 30 project terms.";
  if (list.some(row => row.includes("\0") || forms(row).some(part => !part || part.length > 80))) {
    return "Each name and each spelling needs 1 to 80 characters.";
  }
  return "";
}

/** The first spelling is fed to TinyASR. Local aliases only match complete
 * words and never run over text the user typed, or over another replacement. */
export function vocabulary(scope: WordScope | null) {
  const saved = scope ? read(scope.key).slice(0, 4000) : "";
  const terms = new Set<string>();
  const spelling = new Map<string, string>();
  for (const row of rows(saved).slice(0, 30)) {
    if (wordError(row)) continue;
    const all = forms(row);
    const name = all[0]!;
    terms.add(name);
    for (const variant of all) spelling.set(variant.toLowerCase(), name);
  }
  // An empty dictionary keeps the demo's greedy decoder. With user terms
  // the context graph also gets the project name and the app name.
  if (terms.size) {
    terms.add("Squad");
    const project = clean(scope?.name ?? "");
    if (project && project.length <= 80) terms.add(project);
  }
  const variants = [...spelling.keys()].sort((a, b) => b.length - a.length)
    .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(" ", "\\s+"));
  const pattern = variants.length ? new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${variants.join("|")})(?![\\p{L}\\p{M}\\p{N}_])`, "giu") : null;
  return {
    terms: [...terms],
    spell: (text: string) => pattern ? text.replace(pattern, match => spelling.get(clean(match).toLowerCase()) ?? match) : text,
  };
}
