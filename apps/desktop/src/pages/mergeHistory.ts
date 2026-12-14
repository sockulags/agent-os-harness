import type { ProjectPull } from "@/contracts/ProjectPull";
import { read, write } from "./localDraft";

type Entry = Pick<ProjectPull, "number" | "title">;
const key = (repository: string) => "harness.merged." + repository.toLowerCase();

export function mergedHere(repository: string): Entry[] {
  try {
    const rows = JSON.parse(read(key(repository)) || "[]");
    if (Array.isArray(rows)) {
      return rows.filter(row => Number.isSafeInteger(row?.number) && row.number > 0 && typeof row.title === "string");
    }
  } catch {
    // Invalid local history cannot prevent review of the current pull requests.
  }
  return [];
}

export function recordMerge(repository: string, { number, title }: Entry) {
  const rows = [{ number, title }, ...mergedHere(repository).filter(row => row.number !== number)];
  write(key(repository), JSON.stringify(rows));
  return rows;
}
