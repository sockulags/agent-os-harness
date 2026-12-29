import { presentableDiff } from "@codemirror/merge";
import { ChangeSet, type ChangeSpec, type Text } from "@codemirror/state";

/** How the file ends its lines, or null when it mixes ways, which an editor cannot keep. */
export function lineEnd(text: string): "\n" | "\r\n" | null {
  const windows = text.split("\r\n").length - 1;
  const returns = text.split("\r").length - 1;
  const breaks = text.split("\n").length - 1;
  if (returns !== windows) return null;
  return windows === 0 ? "\n" : breaks === windows ? "\r\n" : null;
}

export function difference(before: Text, after: Text): ChangeSet {
  const now = after.toString();
  const changes = presentableDiff(before.toString(), now, { scanLimit: 500, timeout: 200 });
  return ChangeSet.of(changes.map(({ fromA, toA, fromB, toB }) => ({ from: fromA, to: toA, insert: now.slice(fromB, toB) })), before.length);
}

/**
 * What changed on disk, as changes to the text in the editor. `mine` is what the user wrote since
 * the two were the same. Where both changed the same words the file's version goes in, and the
 * user's own stands beside it as the text before the change, so nothing written is lost.
 */
export function incoming(disk: Text, mine: ChangeSet, now: Text): ChangeSet {
  const changes: ChangeSpec[] = [];
  let last = 0;
  difference(disk, now).iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    const from = Math.max(last, mine.mapPos(fromA, fromA === toA ? 1 : -1));
    const to = Math.max(from, mine.mapPos(toA, 1));
    changes.push({ from, to, insert: inserted });
    last = to;
  });
  return ChangeSet.of(changes, mine.newLength);
}

export interface Block { fromA: number; toA: number; fromB: number; toB: number }

/**
 * What the user writes outside the changes still to look at belongs to the text before them too.
 * Inside one it is part of that change. Null when there is nothing to carry over.
 */
export function carryOver(blocks: readonly Block[], changes: ChangeSet, length: number): ChangeSet | null {
  const kept: ChangeSpec[] = [];
  changes.iterChanges((from, to, _fromB, _toB, insert) => {
    let shift = 0;
    for (const block of blocks) {
      const gone = block.fromB === block.toB;
      if (gone ? from < block.fromB && to > block.fromB : from < block.toB && to >= block.fromB) return;
      if (block.toB <= from) shift = block.toA - block.toB;
    }
    const start = Math.min(length, from + shift);
    kept.push({ from: start, to: Math.min(length, to + shift), insert });
  });
  return kept.length ? ChangeSet.of(kept, length) : null;
}
