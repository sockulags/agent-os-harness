import { useEffect, useState } from "react";

import type { FolderEntry } from "../contracts/FolderEntry";
import type { FolderListing } from "../contracts/FolderListing";
import { IconArrowUp, IconCheck, IconFolder, IconFolderSearch, IconGitBranch } from "@tabler/icons-react";

import { ErrorText } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PANEL, PICKABLE, SELECTED } from "@/lib/glass";
import { cn } from "@/lib/utils";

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
    <Badge variant="secondary" className="max-w-full shrink font-normal">
      <IconGitBranch data-icon="inline-start" />
      <span className="truncate" title={folder.branch ?? undefined}>{folder.branch ? `git · ${folder.branch}` : "git"}</span>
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

  // The picked folder shows among the recent ones even when it was browsed to.
  const cards = value && !recentFolders.some((folder) => folder.path === value.path) ? [value, ...recentFolders] : recentFolders;
  const card = "flex min-w-0 flex-col items-start gap-1 rounded-xl aria-pressed:ring-1 aria-pressed:ring-teal-600 dark:aria-pressed:ring-teal-400 px-3.5 py-2.5 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/30";

  return (
    <div className="@container/projects flex flex-col gap-2" role="group" aria-label="Project folder">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium">
          Project
          {value && <span className="ml-2 font-normal text-muted-foreground" title={value.path}>· {value.name}</span>}
        </span>
        <button type="button" className="flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-600/10 dark:text-teal-300"
          onClick={() => (open ? setOpen(false) : browse())} aria-expanded={open}>
          <IconFolderSearch className="size-4" aria-hidden />
          {open ? "Close" : "Choose folder"}
        </button>
      </div>
      <div className="-m-1 grid max-h-44 grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-2 overflow-y-auto p-1" aria-label="Recent projects">
        <button type="button" className={cn(card, value === null ? SELECTED : PICKABLE)} aria-pressed={value === null} onClick={() => choose(null)}>
          <span className="flex w-full items-center justify-between font-medium">
            No project
            {value === null && <IconCheck className="size-4 text-teal-700 dark:text-teal-300" aria-hidden />}
          </span>
          <span className="text-[0.7rem] leading-4 text-muted-foreground">Scratch folder, no builders</span>
        </button>
        {cards.map((folder) => {
          const picked = value?.path === folder.path;
          return (
            <button
              key={folder.path}
              type="button"
              className={cn(card, picked ? SELECTED : PICKABLE)}
              aria-pressed={picked}
              title={folder.path}
              onClick={() => choose(folder)}
            >
              <span className="flex w-full min-w-0 items-center gap-2">
                <IconFolder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate font-medium">{folder.name}</span>
                {picked && <IconCheck className="ml-auto size-4 shrink-0 text-teal-700 dark:text-teal-300" aria-hidden />}
              </span>
              <span className="flex w-full min-w-0 items-center gap-1.5">
                <GitBadge folder={folder} />
                <span className="min-w-0 truncate font-mono text-[0.7rem] text-muted-foreground">{folder.path}</span>
              </span>
            </button>
          );
        })}
      </div>

      {open && (
        <div className={cn("flex flex-col gap-2 rounded-2xl p-3", PANEL)} role="region" aria-label="Browse folders">
          <form
            className="flex flex-wrap gap-2"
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
              autoFocus
              aria-label="Folder path"
              value={typed}
              placeholder="Start places"
              onChange={(event) => setTyped(event.target.value)}
            />
            <Input
              className="w-full @min-[30rem]/projects:w-40"
              aria-label="Filter folders"
              value={filter}
              placeholder="Filter"
              onChange={(event) => setFilter(event.target.value)}
            />
          </form>
          {error && <ErrorText>{error}</ErrorText>}
          <ul className="flex max-h-64 flex-col overflow-y-auto">
            {shown.map((folder) => (
              <li key={folder.path} className="flex items-center gap-2 rounded-xl pr-1 hover:bg-foreground/5">
                <button type="button" className="flex min-w-0 flex-1 flex-wrap items-center gap-2 px-2 py-1.5 text-left text-sm wrap-anywhere" onClick={() => go(folder.path)}>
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
