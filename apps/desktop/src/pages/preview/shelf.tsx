import { message } from "@/lib/utils";
import { useSyncExternalStore, useState } from "react";
import { IconBookmark, IconBookmarkFilled } from "@tabler/icons-react";
import { control, type Target, type Size } from "./model";

export type Shot = {thread:string; title:string; target:Target; version:string; size:Size; image:HTMLCanvasElement};
let snapshots: readonly Shot[] = [];
const listeners = new Set<() => void>();
function subscribe(changed: () => void) {
  listeners.add(changed);
  return () => { listeners.delete(changed); };
}

export function useSnapshots() {
  return useSyncExternalStore(subscribe, () => snapshots);
}

export function forget(version:string) {
  snapshots = snapshots.filter(shot => shot.version !== version);
  listeners.forEach(changed => changed());
}

export function keep(shot:Shot) {
  if (snapshots.some(s => s.version === shot.version)) return;
  const pixels = (s: Shot) => s.image.width*s.image.height;
  if (snapshots.length >= 8 || snapshots.reduce((n,s) => n + pixels(s),pixels(shot)) > 32_000_000)
    throw Error("Remove an older snapshot from Compare to make space.");
  snapshots = [...snapshots,shot];
  listeners.forEach(changed => changed());
}

export function Keep(shot: Shot) {
  const [error,setError] = useState("");
  const selected = useSnapshots().some(s => s.version === shot.version);
  return <>
    <button className={control} aria-pressed={selected} title="Keep a comparison copy in memory until Harness closes"
      onClick={() => {
        setError("");
        try { if (selected) forget(shot.version); else keep(shot); }
        catch (reason) { setError(message(reason)); }
      }}>{selected ? <IconBookmarkFilled/> : <IconBookmark/>}{selected ? "Kept" : "Keep"}</button>
    {error && <span role="alert">{error}</span>}
  </>;
}
