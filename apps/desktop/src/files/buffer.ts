import { EditorState, StateEffect, Text, type Transaction, type TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import type { FileSave } from "@/contracts/FileSave";
import type { SlideStyle } from "@/contracts/SlideStyle";
import type { ThreadFile } from "@/contracts/ThreadFile";
import { message } from "@/lib/utils";
import { changeComments, comments, type FileComment, type Hooks } from "./comments";
import { blocks, createState, fromDisk, loadLanguage } from "./editor";
import { difference, incoming, lineEnd } from "./merge";

export interface FilesApi {
  list(id: string): Promise<string[]>;
  read(id: string, path: string): Promise<ThreadFile>;
  /** A picture in the folder, as an address that holds the picture itself. */
  picture(id: string, path: string): Promise<string>;
  /** Puts a new file in the folder and answers with the path it got. */
  put(id: string, path: string, data: Blob): Promise<string>;
  /** The address of a film or sound in the folder, which is read in parts as it plays. */
  play(id: string, path: string): Promise<string>;
  /** A PowerPoint file in the folder, as base64. */
  presentation(id: string, path: string): Promise<string>;
  /** Puts a new slides file in the folder. Fails when one with that name is there. */
  createSlides(id: string, path: string, text: string): Promise<string>;
  save(id: string, path: string, text: string, stamp: string): Promise<FileSave>;
  /** The looks that the user saved for slides, in all projects. */
  styles(): Promise<SlideStyle[]>;
  /** Saves the look of a slides file under a name. Answers with the style that had the name before. */
  saveStyle(id: string, path: string, name: string, replace: boolean): Promise<string | null>;
  /** Without a text the style goes away. Answers with the one before. */
  setStyle(name: string, text: string | null): Promise<string | null>;
  renameStyle(name: string, to: string): Promise<void>;
}

const SAVE_AFTER = 400;
/** Long enough for another program to finish a file it has begun to write. */
const SETTLED_AFTER = 60;
const KEPT = 20;
const BOM = "\ufeff";
const MIXED = "This file mixes Windows and Unix line endings, so it can only be read here.";

const toText = (text: string) => Text.of(text.replace(BOM, "").split(/\r?\n/));

type Kept = Pick<FileComment, "from" | "text" | "state"> & { quote: string };

/**
 * One open file. It lives on when its panel closes, with what was undone, commented and not yet
 * saved, so closing never costs anything.
 */
export class FileBuffer {
  state: EditorState;
  view: EditorView | null = null;
  error: string | null = null;
  readonly nodes = new Map<string, HTMLElement>();
  /** What the page does when the user marks text. */
  actions = { start: () => {}, attach: () => {} };
  version = 0;
  private disk: Text;
  private stamp: string;
  private end: ReturnType<typeof lineEnd>;
  private bom: boolean;
  private place: StateEffect<unknown> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private queue: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();
  private kept: readonly FileComment[] = [];

  constructor(readonly thread: string, private api: FilesApi, file: ThreadFile) {
    this.path = file.path;
    this.stamp = file.stamp;
    this.end = lineEnd(file.text);
    this.bom = file.text.startsWith(BOM);
    this.disk = toText(file.text);
    const hooks: Hooks = {
      place: (id, node) => { this.nodes.set(id, node); this.tell(); },
      gone: (id, node) => { if (this.nodes.get(id) === node) { this.nodes.delete(id); this.tell(); } },
      start: () => this.actions.start(),
      attach: () => this.actions.attach(),
    };
    this.state = createState(file.path, this.disk.toString(), this.end === null, hooks, EditorView.updateListener.of((update) => {
      this.follow(update.state, update.docChanged);
    }));
    if (this.end === null) this.error = MIXED;
    this.recall();
  }

  readonly path: string;

  get unsaved() { return !this.state.doc.eq(this.disk); }
  get changes() { return blocks(this.state); }
  get comments() { return this.state.field(comments); }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  show(parent: HTMLElement) {
    const view = new EditorView({ state: this.state, parent, ...this.place && { scrollTo: this.place as StateEffect<never> } });
    this.view = view;
    void loadLanguage(view, this.path, () => this.view === view).catch(() => undefined);
    return () => {
      this.place = view.scrollSnapshot();
      this.view = null;
      view.destroy();
      this.nodes.clear();
      void this.flush();
    };
  }

  dispatch(spec: TransactionSpec) {
    if (this.view) this.view.dispatch(spec);
    else {
      const next = this.state.update(spec);
      this.follow(next.state, next.docChanged);
    }
  }

  /** For commands made for an editor, also when the file shows in another way. */
  apply = (tr: Transaction) => {
    if (this.view) this.view.dispatch(tr);
    else this.follow(tr.state, tr.docChanged);
  };

  comment(change: (list: FileComment[]) => FileComment[]) { this.dispatch({ effects: changeComments.of(change) }); }

  /** Saves what is written and says whether the file now holds it. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    await this.run(() => this.write());
    return !this.unsaved;
  }

  /** Takes in what others have written to the file. */
  reload() {
    return this.run(async () => {
      await this.take();
      if (this.unsaved) await this.write();
    });
  }

  /** One read or save at a time, so that an old answer never lands on newer text. */
  private run(work: () => Promise<void>) {
    this.queue = this.queue.then(work).then(() => this.end === null ? MIXED : null, message).then((error) => {
      this.error = error;
      this.tell();
    });
    return this.queue;
  }

  private async write() {
    while (this.unsaved && this.end !== null) {
      const { doc } = this.state;
      const text = (this.bom ? BOM : "") + doc.sliceString(0, doc.length, this.end);
      const result = await this.api.save(this.thread, this.path, text, this.stamp);
      if (result.kind === "changed") await this.take();
      else {
        this.disk = doc;
        this.stamp = result.stamp;
      }
    }
  }

  /** Most programs empty a file before they write it. Half a file would look like a great change. */
  private async take() {
    let file = await this.api.read(this.thread, this.path);
    while (file.stamp !== this.stamp) {
      await new Promise((done) => setTimeout(done, SETTLED_AFTER));
      const next = await this.api.read(this.thread, this.path);
      if (next.stamp === file.stamp) return this.receive(file);
      file = next;
    }
  }

  private receive(file: ThreadFile) {
    const next = toText(file.text);
    const changes = incoming(this.disk, difference(this.disk, this.state.doc), next);
    this.disk = next;
    this.stamp = file.stamp;
    this.end = lineEnd(file.text);
    this.bom = file.text.startsWith(BOM);
    if (changes.empty) return;
    this.dispatch({ changes, annotations: [fromDisk.of(true)], userEvent: "disk" });
    const first = this.changes[0];
    if (this.view && !this.view.hasFocus && first) this.reveal(first.fromB);
  }

  reveal(at: number) {
    this.view?.dispatch({ effects: EditorView.scrollIntoView(Math.min(at, this.state.doc.length), { y: "center" }) });
  }

  private follow(state: EditorState, edited: boolean) {
    this.state = state;
    if (edited) {
      clearTimeout(this.timer);
      if (this.unsaved) this.timer = setTimeout(() => void this.flush(), SAVE_AFTER);
    }
    this.tell();
  }

  private tell() {
    this.version++;
    if (this.comments !== this.kept) this.remember();
    for (const listener of this.listeners) listener();
  }

  private get key() { return `harness.thread.${this.thread}.file.${this.path}`; }

  /** Comments that are not sent yet are the user's own words, so they outlive the app. */
  private remember() {
    this.kept = this.comments;
    const list: Kept[] = this.comments.filter((comment) => comment.state !== "sent" && comment.text.trim())
      .map(({ from, to, text, state }) => ({ from, text, state, quote: this.state.doc.sliceString(from, to) }));
    try {
      if (list.length) localStorage.setItem(this.key, JSON.stringify(list));
      else localStorage.removeItem(this.key);
    } catch { /* Without storage they last as long as the app. */ }
  }

  private recall() {
    let list: Kept[] = [];
    try { list = JSON.parse(localStorage.getItem(this.key) ?? "[]") as Kept[]; } catch { return; }
    if (!list.length) return;
    const text = this.state.doc.toString();
    this.comment(() => list.map(({ from, quote, text: words, state }) => {
      const at = nearest(text, quote, from);
      return { id: crypto.randomUUID(), from: at, to: Math.min(text.length, at + (text.startsWith(quote, at) ? quote.length : 0)), text: words, state };
    }));
  }
}

function nearest(text: string, quote: string, from: number) {
  if (text.startsWith(quote, from)) return from;
  const after = text.indexOf(quote, from);
  const before = text.lastIndexOf(quote, from);
  if (after < 0 && before < 0) return Math.min(from, text.length);
  return before < 0 || (after >= 0 && after - from < from - before) ? after : before;
}

/** Where a line starts, or the nearest there is. */
export function lineStart({ state: { doc } }: FileBuffer, line: number) {
  return doc.line(Math.max(1, Math.min(line, doc.lines))).from;
}

const open = new Map<string, FileBuffer>();
const name = (thread: string, path: string) => `${thread}\n${path}`;

export async function openBuffer(thread: string, path: string, api: FilesApi): Promise<FileBuffer> {
  const known = open.get(name(thread, path));
  if (known) {
    await known.reload();
    return known;
  }
  const file = await api.read(thread, path);
  const again = open.get(name(thread, file.path));
  if (again) return again;
  const buffer = new FileBuffer(thread, api, file);
  open.set(name(thread, file.path), buffer);
  for (const [key, old] of open) {
    if (open.size <= KEPT) break;
    if (!old.view && !old.unsaved && old !== buffer) open.delete(key);
  }
  return buffer;
}

/** Before a message goes, the agent must be able to read what the user wrote. */
export async function flushFiles(thread: string) {
  await Promise.all([...open.values()].filter((buffer) => buffer.thread === thread && buffer.unsaved).map((buffer) => buffer.flush()));
}

export function forgetFiles() { open.clear(); }
