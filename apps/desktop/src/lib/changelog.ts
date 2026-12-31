export interface Release {
  version: string;
  date: string;
  /** Markdown, as written in CHANGELOG.md. */
  notes: string;
}

/** The released versions in CHANGELOG.md, newest first. Unreleased notes are left out. */
export function releases(changelog: string): Release[] {
  return changelog.split(/^## /m).slice(1).flatMap((section) => {
    const [heading = "", ...lines] = section.split(/\r?\n/);
    const [version = "", date = ""] = heading.split(" · ");
    if (!/^\d+\.\d+\.\d+(?:-beta\.\d+)?$/.test(version)) return [];
    // The last section is followed by a line about older versions, which is not part of it.
    const notes = lines.join("\n").replace(/^Older versions are listed[\s\S]*/m, "").trim();
    return [{ version, date: date.trim(), notes }];
  });
}
