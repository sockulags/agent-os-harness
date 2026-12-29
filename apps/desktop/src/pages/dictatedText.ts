import type { Ear } from "./listening";

export interface Field {
  /** Where the caret is, or what is marked. */
  selection(): [start: number, end: number];
  write(value: string, caret: number): void;
}

/** What to paint while someone dictates: the words from `from`, and from `heard` on they may still change. */
export interface Spoken { id: number; value: string; from: number; heard: number; to: number }

interface Region { id: number; from: number; to: number; lead: string; tail: string; words: string; heard: string }

const space = /^\s|\s$/;
const wordsOf = ({ words, heard }: Region) => [words, heard].filter(Boolean).join(" ");
const endOf = (region: Region) => {
  const words = wordsOf(region);
  return words ? region.from + region.lead.length + words.length : region.from;
};
const heardFrom = (region: Region) => endOf(region) - region.heard.length;

/** Writes speech where the caret is, in a text the user may go on editing. */
export class DictatedText implements Ear<number> {
  private round = 0;
  private count = 0;
  private region: Region | null = null;

  constructor(private text: string, private field: Field) {}

  get value() { return this.text; }

  begin = () => this.round;
  isCurrent = (round: number) => round === this.round;
  isCommand = () => false;

  hearing = (heard: string) => {
    if (heard && !this.region?.heard) this.place();
    if (!this.region || this.region.heard === heard) return;
    this.region.heard = heard;
    this.put();
  };

  hear = (words: string, round = this.round) => {
    if (!this.isCurrent(round) || !words) return;
    if (!this.region) this.place();
    this.region!.words = [this.region!.words, words].filter(Boolean).join(" ");
    this.put();
  };

  /** The text changed by something else than speech. What the user does to words on their way wins over the rest of them. */
  edited(next: string) {
    const before = this.text;
    if (next === before) return;
    this.text = next;
    const region = this.region;
    if (!region) return;
    if (!region.heard) {
      this.region = null;
      return;
    }
    const shortest = Math.min(before.length, next.length);
    let start = 0;
    while (start < shortest && before[start] === next[start]) start++;
    let same = 0;
    while (same < shortest - start && before[before.length - 1 - same] === next[next.length - 1 - same]) same++;
    const end = before.length - same;
    const heard = heardFrom(region);
    if (start < endOf(region) && end > heard) this.drop();
    else if (end <= heard) {
      const moved = next.length - before.length;
      Object.assign(region, { from: heard + moved, to: region.to + moved, lead: "", words: "" });
    }
  }

  /** Forgets the words on their way. What is written stays. */
  drop() {
    this.round++;
    this.region = null;
  }

  spoken(): Spoken | null {
    const { region } = this;
    if (!region || !wordsOf(region)) return null;
    return { id: region.id, value: this.text, from: region.from + region.lead.length, heard: heardFrom(region), to: endOf(region) };
  }

  /** Speech goes on where it ended, unless the caret has moved. */
  private place() {
    const [from, to] = this.field.selection();
    if (this.region && from === to && from === endOf(this.region)) return;
    const before = this.text.slice(0, from);
    const after = this.text.slice(to);
    this.region = { id: ++this.count, from, to, words: "", heard: "",
      lead: before && !space.test(before.at(-1)!) ? " " : "", tail: after && !space.test(after[0]!) ? " " : "" };
  }

  private put() {
    const region = this.region!;
    const words = wordsOf(region);
    const all = words && region.lead + words + region.tail;
    const [caret] = this.field.selection();
    const old = region.to;
    this.text = this.text.slice(0, region.from) + all + this.text.slice(old);
    region.to = region.from + all.length;
    // The caret follows the words, unless the user has put it somewhere else.
    const away = caret < region.from ? caret : caret > old ? caret + region.to - old : null;
    this.field.write(this.text, away ?? endOf(region));
  }
}
