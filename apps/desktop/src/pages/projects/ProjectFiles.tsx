import { useEffect, useState } from "react";

import type { Api } from "@/api";
import { AttachButton, FileRow, MediaGroups } from "@/components/media";
import { ErrorText } from "@/components/page";
import type { Project } from "@/contracts/Project";
import type { ProjectFile } from "@/contracts/ProjectFile";
import type { ThreadRow } from "@/contracts/ThreadRow";
import { message } from "@/lib/utils";
import { moment } from "../scheduleWords";
import { Part, Remove, useChange } from "./parts";

export type FilesApi = "projectFiles" | "addProjectFiles" | "removeProjectFile" | "saveAttachment";

const FIRST = 4;

/** The project's files, or null until they are known. */
export function useProjectFiles(api: Pick<Api, FilesApi>, project: Project, rows: ThreadRow[]) {
  const [files, setFiles] = useState<ProjectFile[] | null>(api.projectFiles ? null : []);
  const [failed, setFailed] = useState<string | null>(null);
  // A thread has new files when it stops working, and the project is read again after an upload.
  const moment = rows.map(({ meta, status }) => meta.id + status).join();
  useEffect(() => {
    let current = true;
    api.projectFiles?.(project.id).then(
      (found) => { if (current) { setFiles(found); setFailed(null); } },
      (failure: unknown) => { if (current) { setFiles((known) => known ?? []); setFailed(message(failure)); } },
    );
    return () => { current = false; };
  }, [api, project, moment]);
  return { files, failed };
}

interface Props {
  api: Pick<Api, FilesApi>;
  project: string;
  known: ReturnType<typeof useProjectFiles>;
  rows: ThreadRow[];
  onOpen(thread: string): void;
  /** Lists every file with where it comes from and a way to remove it. */
  managed?: boolean;
}

/** Images, videos and documents from every thread, and what the user put in the project. */
export function ProjectFiles({ api, project, known: { files, failed }, rows, onOpen, managed }: Props) {
  const [all, setAll] = useState(false);
  const { busy, error, run } = useChange();
  const add = (picked: File[]) => void run((async () => {
    const saved = [];
    for (const file of picked) saved.push(await api.saveAttachment(file));
    await api.addProjectFiles?.(project, saved);
  })());

  const pictures = (files ?? []).filter(({ file }) => file.kind !== "file").map(({ file }) => file);
  const others = (files ?? []).filter(({ file }) => file.kind === "file");
  const shown = managed ? files ?? [] : all ? others : others.slice(0, FIRST);
  // The project's own folder ends with its id. A file from elsewhere only leaves the list.
  const own = (path: string) => path.split(/[\\/]/).join("/").includes(`/project-files/${project}/`);
  return (
    <Part title="Files" action={api.addProjectFiles && <AttachButton label="Add files to the project" onFiles={add} disabled={busy} />}>
      {files?.length === 0 && <p className="px-2.5 text-xs text-muted-foreground">None yet. Images, videos and documents from every thread gather here. Files you add can be used by all of them.</p>}
      {pictures.length > 0 && !managed && <div className="px-2.5 pb-1 *:items-start"><MediaGroups compact tiles groups={[{ folder: null, files: pictures, total: pictures.length }]} /></div>}
      <ul className="flex flex-col gap-1 px-2.5">
        {shown.map(({ file, thread, at }) => {
          const row = rows.find(({ meta }) => meta.id === thread);
          if (managed) return (
            <li key={file.path} className="flex min-w-0 items-center gap-2">
              <div className="flex min-w-0 flex-1 flex-col">
                <FileRow file={file} />
                <span className="flex min-w-0 px-1 text-xs text-muted-foreground">
                  <span className="shrink-0">{moment(at)}</span>
                  {row && <button type="button" className="ml-1 min-w-0 truncate hover:text-foreground" onClick={() => onOpen(row.meta.id)}>· {row.meta.title}</button>}
                </span>
              </div>
              {api.removeProjectFile && <Remove name={file.path.split(/[\\/]/).at(-1) ?? file.path} label={own(file.path) ? "Delete" : "Remove"} busy={busy} onRemove={() => void run(api.removeProjectFile?.(project, file.path))} />}
            </li>
          );
          return (
            <li key={file.path} className="flex min-w-0 flex-col">
              <FileRow file={file} />
              {row && <button type="button" className="min-h-6 max-w-full truncate px-1 text-left text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-10" onClick={() => onOpen(row.meta.id)}>{row.meta.title}</button>}
            </li>
          );
        })}
      </ul>
      {!managed && others.length > FIRST && <button type="button" className="min-h-7 px-2.5 text-left text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-10" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${others.length} documents`}</button>}
      {(error ?? failed) && <ErrorText className="px-2.5 text-xs">{error ?? failed}</ErrorText>}
    </Part>
  );
}
