import { useEffect, useRef, useState } from "react";

import type { FolderEntry } from "../contracts/FolderEntry";
import type { FolderListing } from "../contracts/FolderListing";
import { IconArrowUp, IconChevronDown, IconSearch, IconCheck, IconFolder, IconFolderSearch, IconGitBranch } from "@tabler/icons-react";

import { ErrorText } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { folderName } from "../components/thread-row";
import { isThreadCopy } from "@/lib/project";
import { touch } from "@/lib/touch";
import { cn, message } from "@/lib/utils";

const PROJECTS = "harness.projectFolders";
/** Recent folders that get a button of their own; the rest are in the list. */
const QUICK = 4;

function savedProjects(): string[] {
  try {
    const paths: unknown = JSON.parse(localStorage.getItem(PROJECTS) ?? "[]");
    return Array.isArray(paths) ? paths.filter((path) => typeof path === "string" && path && !isThreadCopy(path)) : [];
  } catch {
    return [];
  }
}

interface Props {
  /** Before the first thread, the button says what it is for. */
  first?: boolean;
  /** Whether recent folders get buttons of their own. */
  quick?: boolean;
  /** The chosen folder; none runs the thread in a scratch folder. */
  value: FolderEntry | null;
  composer: React.RefObject<HTMLTextAreaElement | null>;
  onChange(folder: FolderEntry | null): void;
  /** Project folders of earlier threads, newest first. */
  recent: string[];
  chooseProject?(): Promise<FolderEntry | null>;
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
export function FolderPicker({ first, quick: offered = true, value, composer, onChange, recent, listFolders, chooseProject }: Props) {
  const [open, setOpen] = useState(false);
  const [listing, setListing] = useState<FolderListing | null>(null);

  const [filter, setFilter] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [saved, setSaved] = useState(savedProjects);
  const [storageError, setStorageError] = useState(false);
  const remember = (paths: string[]) => {
    setSaved(paths);
    try {
      localStorage.setItem(PROJECTS, JSON.stringify(paths));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  };

  const navigation = useRef(0);
  const go = (path: string | null) => {
    const request = ++navigation.current;
    setListing(null);
    setError(null);
    setFilter("");
    listFolders(path).then(
      (loaded) => {
        if (request !== navigation.current) return;
        setListing(loaded);
        setTyped(loaded.folder?.path ?? "");
      },
      (failure: unknown) => {
        if (request === navigation.current) setError(message(failure));
      },
    );
  };

  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [browsing, setBrowsing] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const picked = useRef(false);
  const paths = [...new Set([...saved, ...recent])];
  const normalize = (path: string) => path.replaceAll("\\", "/").toLowerCase();
  const term = normalize(query.trim());
  const matches = paths.filter((path) => normalize(path).includes(term));
  const active = Math.min(cursor, matches.length - 1);
  const shown = (listing?.folders ?? []).filter((folder) => folder.name.toLowerCase().includes(filter.trim().toLowerCase()));

  useEffect(() => {
    options.current?.children[active]?.scrollIntoView?.({ block: "nearest" });
  }, [active, query]);

  const changeOpen = (next: boolean) => {
    navigation.current++;
    if (next) {
      picked.current = false;
      setBrowsing(false);
      setQuery("");
      setCursor(0);
      setError(null);
    }
    setOpen(next);
  };
  const choose = (folder: FolderEntry | null) => {
    if (folder && !isThreadCopy(folder.path)) remember([folder.path, ...saved.filter((path) => path !== folder.path)]);
    picked.current = true;
    changeOpen(false);
    onChange(folder);
  };
  const select = async (path?: string) => {
    if (!path && !chooseProject) {
      setBrowsing(true);
      go(value?.path ?? null);
      return;
    }
    const request = ++navigation.current;
    setError(null);
    try {
      const folder = path ? (await listFolders(path)).folder : await chooseProject?.();
      if (request === navigation.current && folder) choose(folder);
    } catch (failure) {
      if (request === navigation.current) setError(message(failure));
    }
  };

  // The newest work first: most threads start where the last one was.
  const quick = value || !offered ? [] : [...new Set([...recent, ...saved])].slice(0, QUICK);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {/* The recent projects come late: they follow the picker, on one row that slides sideways when it is full. */}
      <div className="-m-1 flex min-w-0 items-center gap-2 overflow-x-auto p-1 [scrollbar-width:none]">
      <Popover open={open} onOpenChange={changeOpen}>
        <PopoverTrigger
          aria-label={`Folder: ${value?.name ?? "No folder"}`}
          title={value?.path}
          className={cn("flex max-w-full shrink-0 items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm hover:bg-muted", (value || offered) ? "font-medium" : "max-w-40 gap-1.5 rounded-lg border-transparent px-2 py-1 text-xs text-muted-foreground", first && !value && "border-transparent bg-primary text-primary-foreground hover:bg-primary/90 [&_svg]:text-current")}
        >
          <IconFolder className="size-4 shrink-0" />
          <span className="truncate">{value?.name ?? (first && touch() ? "Choose a folder on your computer" : "Choose a folder")}</span>
          {value && <GitBadge folder={value} />}
          <IconChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={8}
          initialFocus={search}
          finalFocus={() => picked.current ? composer.current : true}
          aria-label="Folders"
          className="max-h-[var(--available-height)] w-[min(23rem,calc(100vw-2rem))] gap-0 overflow-y-auto rounded-2xl bg-popover p-1.5 shadow-xl"
        >
          {!browsing ? (
            <>
              <div className="flex items-center gap-2 border-b px-2 py-2">
                <IconSearch className="size-4 shrink-0 text-muted-foreground" />
                <input
                  ref={search}
                  role="combobox"
                  aria-label="Search folders"
                  aria-expanded="true"
                  aria-controls="project-options"
                  aria-activedescendant={active >= 0 ? `project-${active}` : undefined}
                  placeholder="Search by name or path"
                  className="min-w-0 flex-1 bg-transparent py-1 outline-none"
                  value={query}
                  onChange={(event) => { setQuery(event.target.value); setCursor(0); }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || !matches.length) return;
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void select(matches[active]);
                    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                      event.preventDefault();
                      setCursor((active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
                    }
                  }}
                />
                <button type="button" className="shrink-0 whitespace-nowrap rounded-md border px-1.5 text-xs text-muted-foreground" onClick={() => changeOpen(false)}>Esc</button>
              </div>
              <div className="px-2 pt-2 pb-1 text-xs text-muted-foreground">
                {term ? (matches.length ? "Results" : "No matching folders") : paths.length ? "Recently used" : "Choose a folder to save your first folder"}
              </div>
              <div ref={options} id="project-options" role="listbox" aria-label="Folders" className="max-h-56 min-h-0 overflow-y-auto">
                {matches.map((path, index) => (
                  <button
                    key={path}
                    id={`project-${index}`}
                    role="option"
                    aria-selected={value?.path === path}
                    tabIndex={-1}
                    type="button"
                    title={path}
                    onClick={() => void select(path)}
                    className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-muted", active === index && "bg-muted")}
                  >
                    <IconCheck className={cn("size-4 shrink-0 text-teal-500", value?.path !== path && "invisible")} />
                    <span className="max-w-[65%] shrink-0 truncate font-medium">{folderName(path)}</span>
                    <span className="ml-auto truncate text-xs text-muted-foreground" dir="rtl"><bdi>{path.slice(0, -folderName(path).length).replace(/[\\/]$/, "")}</bdi></span>
                  </button>
                ))}
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-between border-t pt-1">
                <Button variant="ghost" className="text-teal-700 dark:text-teal-300" onClick={() => void select()}>
                  <IconFolderSearch /> Choose folder
                </Button>
                <Button variant="ghost" onClick={() => choose(null)}>No folder</Button>
              </div>
              {value && saved.includes(value.path) && (
                <button type="button" className="p-2 text-left text-xs text-muted-foreground hover:underline"
                  onClick={() => {
                    remember(saved.filter((path) => path !== value.path));
                    choose(null);
                  }}>
                  {recent.includes(value.path) ? "Keep only in recent folders" : "Forget folder"}
                </button>
              )}
            </>
          ) : (
            <div className="flex flex-col gap-2 p-2" role="region" aria-label="Browse folders">
              <form
                className="flex flex-wrap gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  go(typed.trim() || null);
                }}
              >
                <Button type="button" variant="outline" size="icon" disabled={!listing?.folder} onClick={() => go(listing?.parent ?? null)} aria-label="Up one folder">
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
                <Button type="submit" variant="outline">Go</Button>
                <Input
                  className="w-full @min-[30rem]/projects:w-40"
                  aria-label="Filter folders"
                  value={filter}
                  placeholder="Filter"
                  onChange={(event) => setFilter(event.target.value)}
                />
              </form>

              <ul className="flex max-h-64 flex-col overflow-y-auto">
                {shown.map((folder) => (
                  <li key={folder.path} className="flex items-center gap-2 rounded-xl pr-1 hover:bg-foreground/5">
                    <button type="button" className="flex min-w-0 flex-1 flex-wrap items-center gap-2 px-2 py-1.5 text-left text-sm wrap-anywhere" onClick={() => go(folder.path)}>
                      <IconFolder className="size-4 text-muted-foreground" aria-hidden />
                      <span>{folder.name}</span>
                      <GitBadge folder={folder} />
                    </button>
                    <Button variant="outline" size="xs" aria-label={`Use ${folder.name}`} onClick={() => choose(folder)}>
                      Use
                    </Button>
                  </li>
                ))}
                {listing && shown.length === 0 && (
                  <li className="px-2 py-1.5 text-sm text-muted-foreground">{filter ? "No folder matches." : "No folders here."}</li>
                )}
              </ul>
              {listing?.folder && typed.trim() === listing.folder.path && (
                <div className="flex items-center gap-3 border-t pt-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">{listing.folder.path}</span>
                  <Button size="sm" onClick={() => choose(listing.folder)}>
                    Use this folder
                  </Button>
                </div>
              )}
            </div>
          )}
          {error && <ErrorText>{error}</ErrorText>}
        </PopoverContent>
      </Popover>
      {quick.length > 0 && (
        <div role="group" aria-label="Recent folders" className="contents">
          {quick.map((path) => (
            <Button key={path} variant="outline" className="max-w-48 shrink-0 rounded-xl" title={path} onClick={() => void select(path)}>
              <IconFolder data-icon="inline-start" className="text-muted-foreground" />
              <span className="truncate">{folderName(path)}</span>
            </Button>
          ))}
        </div>
      )}
      </div>
      {error && !open && <ErrorText>{error}</ErrorText>}
      {storageError && <ErrorText>Could not save your folder list on this device.</ErrorText>}
    </div>
  );
}
