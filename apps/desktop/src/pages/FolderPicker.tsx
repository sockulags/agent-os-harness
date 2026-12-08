import { useEffect, useState } from "react";

import type { FolderEntry } from "../contracts/FolderEntry";
import type { FolderListing } from "../contracts/FolderListing";
import styles from "./FolderPicker.module.css";
import forms from "./ThreadPage.module.css";

interface Props {
  /** The chosen folder; none runs the thread in a scratch folder. */
  value: FolderEntry | null;
  onChange(folder: FolderEntry | null): void;
  /** Project folders of earlier threads, newest first. */
  recent: string[];
  listFolders(path: string | null): Promise<FolderListing>;
}

function Badge({ folder }: { folder: FolderEntry }) {
  if (!folder.repo) return null;
  return <span className={styles.badge}>{folder.branch ? `git · ${folder.branch}` : "git"}</span>;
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
    <div className={styles.picker} role="group" aria-label="Project folder">
      <span className={styles.label}>Project</span>
      <div className={styles.current}>
        {value ? (
          <div className={styles.chosen}>
            <span className={styles.name}>{value.name}</span>
            <Badge folder={value} />
            <span className={styles.path}>{value.path}</span>
          </div>
        ) : (
          <div className={styles.chosen}>
            <span className={styles.name}>No project</span>
            <span className={styles.path}>The thread works in a scratch folder and cannot start a builder.</span>
          </div>
        )}
        <button type="button" className={forms.button} onClick={() => (open ? setOpen(false) : browse())} aria-expanded={open}>
          {open ? "Close" : value ? "Change" : "Choose folder"}
        </button>
        {value && (
          <button type="button" className={forms.button} onClick={() => choose(null)}>
            No project
          </button>
        )}
      </div>

      {recentFolders.length > 0 && (
        <div className={styles.recent} aria-label="Recent projects">
          {recentFolders.map((folder) => (
            <button
              key={folder.path}
              type="button"
              className={styles.recentItem}
              aria-pressed={value?.path === folder.path}
              title={folder.path}
              onClick={() => choose(folder)}
            >
              <span className={styles.name}>{folder.name}</span>
              <Badge folder={folder} />
            </button>
          ))}
        </div>
      )}

      {open && (
        <div className={styles.browser} role="region" aria-label="Browse folders">
          <form
            className={styles.bar}
            onSubmit={(event) => {
              event.preventDefault();
              go(typed.trim() || null);
            }}
          >
            <button type="button" className={forms.button} disabled={!listing?.folder} onClick={() => go(listing?.parent ?? null)} aria-label="Up one folder">
              ↑
            </button>
            <input
              className={forms.textInput}
              aria-label="Folder path"
              value={typed}
              placeholder="Start places"
              onChange={(event) => setTyped(event.target.value)}
            />
            <input
              className={`${forms.textInput} ${styles.filter}`}
              aria-label="Filter folders"
              value={filter}
              placeholder="Filter"
              onChange={(event) => setFilter(event.target.value)}
            />
          </form>
          {error && (
            <p className={forms.error} role="alert">
              {error}
            </p>
          )}
          <ul className={styles.list}>
            {shown.map((folder) => (
              <li key={folder.path} className={styles.row}>
                <button type="button" className={styles.open} onClick={() => go(folder.path)}>
                  <span className={styles.name}>{folder.name}</span>
                  <Badge folder={folder} />
                </button>
                {folder.repo && (
                  <button type="button" className={`${forms.button} ${styles.small}`} aria-label={`Use ${folder.name}`} onClick={() => choose(folder)}>
                    Use
                  </button>
                )}
              </li>
            ))}
            {listing && shown.length === 0 && <li className={styles.empty}>{filter ? "No folder matches." : "No folders here."}</li>}
          </ul>
          {listing?.folder && (
            <div className={styles.footer}>
              <span className={styles.path}>{listing.folder.path}</span>
              <button type="button" className={`${forms.button} ${forms.primary}`} onClick={() => choose(listing.folder)}>
                Use this folder
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
