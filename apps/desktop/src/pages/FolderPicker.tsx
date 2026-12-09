import { useEffect, useState } from "react";

import type { FolderEntry } from "../contracts/FolderEntry";
import type { FolderListing } from "../contracts/FolderListing";
import { IconArrowUp, IconFolder, IconGitBranch } from "@tabler/icons-react";

import { ErrorText } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface Props {
  /** The chosen folder; none runs the thread in a scratch folder. */
  value: FolderEntry | null;
  onChange(folder: FolderEntry | null): void;
  /** Project folders of earlier threads, newest first. */
  recent: string[];
  listFolders(path: string | null): Promise<FolderListing>;
}

function GitBadge({ folder }: { folder: FolderEntry }) {
  if (!folder.repo) return null;
  return (
    <Badge variant="secondary" className="font-normal">
      <IconGitBranch data-icon="inline-start" />
      {folder.branch ? `git · ${folder.branch}` : "git"}
    </Badge>
  );
}

/** Spec 13, rev 6: pick the project from recent ones or by browsing, without typing a path. */
export function FolderPicker({ value, onChange, recent, listFolders }: Props) {
  const [open, setOpen] = useState(false);
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [recentFolders, setRecentFolders] = useState<FolderEntry[]>([]);
  const [filter, setFilter] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);

  const go = (path: string | null) => {
    setError(null);
    setFilter("");
    listFolders(path).then(
      (loaded) => {
        setListing(loaded);
        setTyped(loaded.folder?.path ?? "");
      },
      (failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)),
    );
  };

  const recentKey = recent.join("\n");
  useEffect(() => {
    let current = true;
    const paths = recentKey.split("\n").filter(Boolean);
    void Promise.all(
      paths.map((path) =>
        listFolders(path).then(
          (loaded) => loaded.folder,
          () => null,
        ),
      ),
    ).then((found) => {
      if (current) setRecentFolders(found.filter((folder): folder is FolderEntry => folder !== null));
    });
    return () => {
      current = false;
    };
  }, [recentKey, listFolders]);

  const browse = () => {
    setOpen(true);
    go(value ? value.path : null);
  };
  const choose = (folder: FolderEntry | null) => {
    onChange(folder);
    setOpen(false);
  };
  const shown = (listing?.folders ?? []).filter((folder) => folder.name.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Project folder">
      <span className="text-sm font-medium">Project</span>
      <div className="flex items-center gap-3 rounded-2xl border bg-card px-3 py-2.5">
        <IconFolder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        {value ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-sm font-medium">{value.name}</span>
            <GitBadge folder={value} />
            <span className="basis-full truncate font-mono text-xs text-muted-foreground">{value.path}</span>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-medium">No project</span>
            <span className="text-xs text-muted-foreground">The thread works in a scratch folder and cannot start a builder.</span>
          </div>
        )}
        <Button variant="outline" size="sm" onClick={() => (open ? setOpen(false) : browse())} aria-expanded={open}>
          {open ? "Close" : value ? "Change" : "Choose folder"}
        </Button>
        {value && (
          <Button variant="ghost" size="sm" onClick={() => choose(null)}>
            No project
          </Button>
        )}
      </div>

      {recentFolders.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Recent projects">
          {recentFolders.map((folder) => (
            <button
              key={folder.path}
              type="button"
              className="inline-flex items-center gap-1.5 rounded-2xl border bg-card px-2.5 py-1 text-xs transition-colors hover:bg-muted aria-pressed:border-primary/50 aria-pressed:bg-primary/5"
              aria-pressed={value?.path === folder.path}
              title={folder.path}
              onClick={() => choose(folder)}
            >
              <span className="font-medium">{folder.name}</span>
              <GitBadge folder={folder} />
            </button>
          ))}
        </div>
      )}

      {open && (
        <div className="flex flex-col gap-2 rounded-2xl border bg-card p-3" role="region" aria-label="Browse folders">
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              go(typed.trim() || null);
            }}
          >
            <Button variant="outline" size="icon" disabled={!listing?.folder} onClick={() => go(listing?.parent ?? null)} aria-label="Up one folder">
              <IconArrowUp />
            </Button>
            <Input
              className="flex-1 font-mono text-xs"
              aria-label="Folder path"
              value={typed}
              placeholder="Start places"
              onChange={(event) => setTyped(event.target.value)}
            />
            <Input
              className="w-40"
              aria-label="Filter folders"
              value={filter}
              placeholder="Filter"
              onChange={(event) => setFilter(event.target.value)}
            />
          </form>
          {error && <ErrorText>{error}</ErrorText>}
          <ul className="flex max-h-64 flex-col overflow-y-auto">
            {shown.map((folder) => (
              <li key={folder.path} className="flex items-center gap-2 rounded-xl pr-1 hover:bg-muted/60">
                <button type="button" className="flex flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm" onClick={() => go(folder.path)}>
                  <IconFolder className="size-4 text-muted-foreground" aria-hidden />
                  <span>{folder.name}</span>
                  <GitBadge folder={folder} />
                </button>
                {folder.repo && (
                  <Button variant="outline" size="xs" aria-label={`Use ${folder.name}`} onClick={() => choose(folder)}>
                    Use
                  </Button>
                )}
              </li>
            ))}
            {listing && shown.length === 0 && (
              <li className="px-2 py-1.5 text-sm text-muted-foreground">{filter ? "No folder matches." : "No folders here."}</li>
            )}
          </ul>
          {listing?.folder && (
            <div className="flex items-center gap-3 border-t pt-2">
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">{listing.folder.path}</span>
              <Button size="sm" onClick={() => choose(listing.folder)}>
                Use this folder
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
