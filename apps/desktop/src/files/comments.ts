import { StateEffect, StateField, type EditorState, type Extension, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, showTooltip, type DecorationSet, type Tooltip } from "@codemirror/view";

export interface FileComment {
  id: string;
  from: number;
  to: number;
  text: string;
  /** Being written, sent to the agent, or neither: kept until the user sends them together. */
  state: "draft" | "ready" | "sent";
}

type Change = (comments: FileComment[]) => FileComment[];
export const changeComments = StateEffect.define<Change>();

/** What the marks and buttons in the text ask of the page around them. */
export interface Hooks {
  place(id: string, node: HTMLElement): void;
  /** The node is gone. Another may already stand in its place. */
  gone(id: string, node: HTMLElement): void;
  start(): void;
  attach(): void;
}

class Place extends WidgetType {
  constructor(readonly id: string, readonly hooks: Hooks) { super(); }
  eq(other: Place) { return other.id === this.id; }
  toDOM(view: EditorView) {
    const node = document.createElement("div");
    node.className = "cm-comment-place";
    this.hooks.place(this.id, node);
    if (typeof ResizeObserver !== "undefined") {
      const watch = new ResizeObserver(() => view.requestMeasure());
      watch.observe(node);
      watches.set(node, watch);
    }
    return node;
  }
  destroy(node: HTMLElement) {
    watches.get(node)?.disconnect();
    this.hooks.gone(this.id, node);
  }
  ignoreEvent() { return true; }
}
const watches = new WeakMap<HTMLElement, ResizeObserver>();
const mark = Decoration.mark({ class: "cm-commented" });

export const comments = StateField.define<FileComment[]>({
  create: () => [],
  update(value, tr) {
    let next = value;
    if (tr.docChanged && value.length) {
      next = value.map((comment) => {
        const from = tr.changes.mapPos(comment.from, 1);
        return { ...comment, from, to: Math.max(from, tr.changes.mapPos(comment.to, -1)) };
      });
    }
    for (const effect of tr.effects) if (effect.is(changeComments)) next = effect.value(next);
    return next;
  },
});

function decorate(state: EditorState, hooks: Hooks): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const comment of state.field(comments)) {
    if (comment.to > comment.from && comment.state !== "sent") ranges.push(mark.range(comment.from, comment.to));
    ranges.push(Decoration.widget({ widget: new Place(comment.id, hooks), block: true, side: 1 }).range(state.doc.lineAt(comment.to).to));
  }
  return Decoration.set(ranges, true);
}

function buttons(state: EditorState, hooks: Hooks): Tooltip | null {
  const { main } = state.selection;
  if (main.empty || state.readOnly || state.field(comments).some((comment) => comment.state === "draft")) return null;
  return {
    pos: main.head, above: main.head <= main.anchor, arrow: false,
    create() {
      const dom = document.createElement("div");
      dom.className = "cm-selection-actions";
      for (const [label, hint, run] of [["Comment", "Ctrl+Alt+M", hooks.start], ["Add to message", "", hooks.attach]] as const) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.title = hint;
        // The selection must still be there when the button is used.
        button.onmousedown = (event) => event.preventDefault();
        button.onclick = run;
        dom.append(button);
      }
      return { dom };
    },
  };
}

export function commenting(hooks: Hooks): Extension {
  return [
    comments,
    EditorView.decorations.compute([comments, "doc"], (state) => decorate(state, hooks)),
    showTooltip.compute(["selection", comments, "doc"], (state) => buttons(state, hooks)),
  ];
}

/** `line 12` or `lines 12–14`. */
export function lines(doc: Text, { from, to }: { from: number; to: number }) {
  const first = doc.lineAt(from).number;
  const last = doc.lineAt(Math.max(from, to > from && doc.lineAt(to).from === to ? to - 1 : to)).number;
  return { first, last, words: first === last ? `line ${first}` : `lines ${first}–${last}` };
}
