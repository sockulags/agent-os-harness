import type { FolderEntry } from "../contracts/FolderEntry";
import type { FolderListing } from "../contracts/FolderListing";

/** An invented folder tree for the folder picker: a home folder, a code folder and two repositories. */
const TREE: Record<string, FolderEntry[]> = {
  "C:\\Users\\you": [
    { name: "Documents", path: "C:\\Users\\you\\Documents", repo: false, branch: null },
    { name: "Downloads", path: "C:\\Users\\you\\Downloads", repo: false, branch: null },
  ],
  "C:\\": [
    { name: "code", path: "C:\\code", repo: false, branch: null },
    { name: "Users", path: "C:\\Users", repo: false, branch: null },
  ],
  "C:\\code": [
    { name: "agent-os", path: "C:\\code\\agent-os", repo: true, branch: "agent/beta-skeleton" },
    { name: "billing", path: "C:\\code\\billing", repo: true, branch: "main" },
    { name: "e-shop", path: "C:\\code\\e-shop", repo: true, branch: "main" },
    { name: "my-store", path: "C:\\code\\my-store", repo: true, branch: "main" },
    { name: "scratch", path: "C:\\code\\scratch", repo: false, branch: null },
  ],
};

const ROOTS: FolderEntry[] = [
  { name: "you", path: "C:\\Users\\you", repo: false, branch: null },
  { name: "C:\\", path: "C:\\", repo: false, branch: null },
];

function find(path: string): FolderEntry | null {
  const all = [...ROOTS, ...Object.values(TREE).flat()];
  return all.find((entry) => entry.path === path) ?? null;
}

export async function sampleListFolders(path: string | null): Promise<FolderListing> {
  if (path === null) return { folder: null, parent: null, folders: ROOTS };
  const folder = find(path);
  if (!folder) throw new Error(`could not open ${path}: not found`);
  const cut = path.replace(/\\$/, "").lastIndexOf("\\");
  const parent = path.endsWith(":\\") ? null : path.slice(0, cut) || null;
  return { folder, parent: parent && parent.endsWith(":") ? `${parent}\\` : parent, folders: TREE[path] ?? [] };
}
