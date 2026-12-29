import { defaultKeymap, history, historyKeymap, indentWithTab, invertedEffects, isolateHistory } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, LanguageDescription, bracketMatching, indentOnInput, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { type Chunk, getChunks, getOriginalDoc, originalDocChangeEffect, unifiedMergeView, updateOriginalDoc } from "@codemirror/merge";
import { search, searchKeymap } from "@codemirror/search";
import { Annotation, ChangeSet, Compartment, EditorSelection, EditorState, Prec, type Extension, type Range, type StateEffect, type TransactionSpec } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, drawSelection, highlightSpecialChars, keymap, lineNumbers, placeholder, type Command, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { tags } from "@lezer/highlight";

import { carryOver } from "./merge";
import { commenting, type Hooks } from "./comments";
import { isMarkdown } from "./paths";

/** The text came from the file and not from the user. */
export const fromDisk = Annotation.define<boolean>();

export const blocks = (state: EditorState) => getChunks(state)?.chunks ?? [];

/** What the user writes is not a change to look at, unless it is inside one. */
const own = EditorState.transactionExtender.of((tr) => {
  if (!tr.docChanged || tr.annotation(fromDisk) || tr.isUserEvent("undo") || tr.isUserEvent("redo") || tr.effects.some((effect) => effect.is(updateOriginalDoc))) return null;
  const before = getOriginalDoc(tr.startState);
  const carried = carryOver(blocks(tr.startState), tr.changes, before.length);
  return carried && { effects: originalDocChangeEffect(tr.startState, carried) };
});

/** Undo puts back the text before the changes too, so what was kept or undone can be looked at again. */
const undoable = invertedEffects.of((tr) => {
  const back: StateEffect<unknown>[] = [];
  let before = getOriginalDoc(tr.startState);
  for (const effect of tr.effects) if (effect.is(updateOriginalDoc)) {
    back.unshift(updateOriginalDoc.of({ doc: before, changes: effect.value.changes.invert(before) }));
    before = effect.value.doc;
  }
  return back;
});

/** Takes every change as it is. */
export const keepAll: Command = (view) => {
  const before = getOriginalDoc(view.state);
  const changes = ChangeSet.of({ from: 0, to: before.length, insert: view.state.doc }, before.length);
  view.dispatch({ effects: originalDocChangeEffect(view.state, changes) });
  return true;
};

/** The words that differ, and not whole lines: at the end of a file a line may have no break. */
function revert(state: EditorState, chunks: readonly Chunk[]): TransactionSpec {
  const before = getOriginalDoc(state);
  return {
    changes: chunks.flatMap(({ fromA, fromB, changes }) => changes.map((change) => ({
      from: fromB + change.fromB, to: Math.min(state.doc.length, fromB + change.toB), insert: before.slice(fromA + change.fromA, Math.min(before.length, fromA + change.toA)),
    }))),
    annotations: isolateHistory.of("full"), userEvent: "revert",
  };
}

/** Puts back the text from before the changes. */
export const undoAll: Command = ({ state, dispatch }) => {
  dispatch(state.update(revert(state, blocks(state))));
  return true;
};

function decide(button: HTMLElement, keep: boolean) {
  const editor = button.closest<HTMLElement>(".cm-editor");
  const view = editor && EditorView.findFromDOM(editor);
  if (!view) return;
  const at = view.posAtDOM(button);
  const chunk = blocks(view.state).find(({ fromB, endB }) => fromB <= at && endB >= at);
  if (!chunk) return;
  if (!keep) return view.dispatch(revert(view.state, [chunk]));
  const { doc } = view.state;
  const { length } = getOriginalDoc(view.state);
  const kept = ChangeSet.of(chunk.changes.map((change) => ({
    from: chunk.fromA + change.fromA, to: Math.min(length, chunk.fromA + change.toA), insert: doc.slice(chunk.fromB + change.fromB, Math.min(doc.length, chunk.fromB + change.toB)),
  })), length);
  view.dispatch({ effects: originalDocChangeEffect(view.state, kept), userEvent: "accept" });
}

const wrap = (sign: string): Command => ({ state, dispatch }) => {
  dispatch(state.update(state.changeByRange((range) => {
    const size = sign.length;
    const around = state.sliceDoc(range.from - size, range.from) === sign && state.sliceDoc(range.to, range.to + size) === sign;
    if (around) return {
      changes: [{ from: range.from - size, to: range.from }, { from: range.to, to: range.to + size }],
      range: EditorSelection.range(range.from - size, range.to - size),
    };
    return {
      changes: [{ from: range.from, insert: sign }, { from: range.to, insert: sign }],
      range: EditorSelection.range(range.from + size, range.to + size),
    };
  }), { userEvent: "input", scrollIntoView: true }));
  return true;
};

const ink = (percent: number) => `color-mix(in srgb, var(--foreground) ${percent}%, transparent)`;
const green = "light-dark(oklch(0.62 0.14 160), oklch(0.75 0.15 162))";
const red = "light-dark(oklch(0.58 0.2 25), oklch(0.7 0.17 22))";
const faint = (color: string, percent: number) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;

const look = EditorView.theme({
  "&": { height: "100%", fontSize: "13px", backgroundColor: "transparent", color: "var(--foreground)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.65", overflow: "auto" },
  ".cm-content": { padding: "16px 0 40vh", caretColor: "var(--foreground)" },
  ".cm-line": { padding: "0 24px 0 10px" },
  ".cm-cursor": { borderLeftColor: "var(--foreground)", borderLeftWidth: "1.5px" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { background: "color-mix(in srgb, var(--primary) 24%, transparent)" },
  ".cm-gutters": { backgroundColor: "transparent", color: ink(38), border: "none" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 6px 0 14px", minWidth: "34px" },
  ".cm-commented": { backgroundColor: "color-mix(in srgb, var(--primary) 16%, transparent)", borderBottom: "1.5px solid var(--primary)" },
  ".cm-comment-place": { padding: "6px 24px 10px 10px", fontFamily: "var(--font-sans)", maxWidth: "38rem" },
  ".cm-changedLine": { backgroundColor: faint(green, 11) },
  ".cm-changedText": { background: faint(green, 24) },
  ".cm-deletedChunk": { backgroundColor: faint(red, 9), padding: "0 24px 0 10px", position: "relative" },
  ".cm-deletedChunk .cm-deletedText": { background: faint(red, 24) },
  ".cm-changeGutter": { width: "3px", padding: "0" },
  ".cm-changedLineGutter": { background: green },
  ".cm-deletedLineGutter": { background: red },
  ".cm-deletedChunk .cm-chunkButtons": { insetInlineEnd: "12px", top: "3px", display: "flex", gap: "4px", fontFamily: "var(--font-sans)" },
  ".cm-deletedChunk .cm-chunkButtons button": { margin: "0", padding: "1px 9px", borderRadius: "7px", border: "1px solid var(--border)", background: "var(--popover)", color: "var(--foreground)", fontSize: "13px", lineHeight: "20px" },
  ".cm-deletedChunk .cm-chunkButtons button[name=accept]": { background: "var(--primary)", borderColor: "transparent", color: "var(--primary-foreground)" },
  ".cm-tooltip": { border: "none", backgroundColor: "transparent" },
  ".cm-selection-actions": { display: "flex", gap: "2px", margin: "6px 0", padding: "3px", borderRadius: "10px", background: "var(--popover)", color: "var(--popover-foreground)", boxShadow: `0 0 0 1px ${ink(12)}, 0 8px 24px -8px rgb(0 0 0 / .35)`, fontFamily: "var(--font-sans)" },
  ".cm-selection-actions button": { padding: "4px 10px", borderRadius: "7px", fontSize: "13px" },
  ".cm-selection-actions button:hover": { background: ink(8) },
  ".cm-panels": { backgroundColor: "var(--popover)", color: "var(--popover-foreground)", borderColor: "var(--border)", fontFamily: "var(--font-sans)" },
  ".cm-panel.cm-search": { padding: "8px 28px 8px 12px", fontSize: "13px" },
  ".cm-textfield": { backgroundColor: "transparent", border: "1px solid var(--border)", borderRadius: "7px", padding: "3px 8px", fontSize: "13px" },
  ".cm-button": { backgroundImage: "none", backgroundColor: "transparent", border: "1px solid var(--border)", borderRadius: "7px", fontSize: "13px" },
  ".cm-searchMatch": { backgroundColor: "rgb(245 158 11 / .28)" },
  ".cm-searchMatch-selected": { backgroundColor: "rgb(245 158 11 / .55)" },
  "@media (pointer: coarse)": { ".cm-selection-actions button, .cm-deletedChunk .cm-chunkButtons button": { minHeight: "40px", padding: "4px 14px" }, ".cm-content": { fontSize: "16px" } },
});

const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], color: "light-dark(#8f3f97, #d8a1e6)" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: "light-dark(#2d6a2f, #a5d6a0)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "light-dark(#9a4a00, #f0b27a)" },
  { tag: tags.comment, color: ink(55), fontStyle: "italic" },
  { tag: tags.meta, color: ink(55) },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: "light-dark(#205ea6, #92c5f7)" },
  { tag: [tags.typeName, tags.className, tags.tagName], color: "light-dark(#0b6b69, #7fdbca)" },
  { tag: [tags.propertyName, tags.attributeName], color: "light-dark(#4a5a16, #cbd98a)" },
]);

/** Markdown is read as text: the signs step back and headings stand out, but every sign stays. */
const prose = [
  syntaxHighlighting(HighlightStyle.define([
    { tag: tags.heading1, fontSize: "1.45em", fontWeight: "650" },
    { tag: tags.heading2, fontSize: "1.22em", fontWeight: "650" },
    { tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6], fontWeight: "650" },
    { tag: tags.strong, fontWeight: "650" },
    { tag: tags.emphasis, fontStyle: "italic" },
    { tag: tags.strikethrough, textDecoration: "line-through" },
    { tag: tags.link, color: "var(--primary)" },
    { tag: tags.url, color: ink(55) },
    { tag: tags.quote, color: ink(75) },
    { tag: [tags.processingInstruction, tags.contentSeparator], color: ink(42), fontWeight: "400" },
    { tag: tags.monospace, fontFamily: "var(--font-mono)", fontSize: "13px" },
  ])),
  EditorView.theme({ ".cm-line, .cm-comment-place, .cm-deletedChunk": { paddingLeft: "14px" }, ".cm-content": { fontFamily: "var(--font-sans)", fontSize: "15px" }, ".cm-fixed": { fontFamily: "var(--font-mono)", fontSize: "13px" } }),
  ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = fixed(view); }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) this.decorations = fixed(update.view);
    }
  }, { decorations: (plugin) => plugin.decorations }),
];

/** Tables and code line up only when every letter is as wide. */
function fixed(view: EditorView): DecorationSet {
  const starts = new Set<number>();
  for (const { from, to } of view.visibleRanges) syntaxTree(view.state).iterate({
    from, to,
    enter: ({ name, from, to }) => {
      if (name !== "Table" && name !== "FencedCode" && name !== "FrontMatter") return;
      for (let at = from; at <= to;) {
        const line = view.state.doc.lineAt(at);
        starts.add(line.from);
        at = line.to + 1;
      }
      return false;
    },
  });
  const ranges: Range<Decoration>[] = [...starts].sort((a, b) => a - b).map((at) => Decoration.line({ class: "cm-fixed" }).range(at));
  return Decoration.set(ranges);
}

const language = new Compartment();

export function createState(path: string, text: string, readOnly: boolean, hooks: Hooks, changed: Extension): EditorState {
  const writing = isMarkdown(path);
  return EditorState.create({
    doc: text,
    extensions: [
      Prec.high(keymap.of([
        { key: "Ctrl-Alt-m", mac: "Cmd-Alt-m", run: (view) => { if (view.state.selection.main.empty) return false; hooks.start(); return true; } },
        ...writing ? [{ key: "Mod-b", run: wrap("**"), stopPropagation: true }, { key: "Mod-i", run: wrap("_") }] : [],
      ])),
      history(), drawSelection(), highlightSpecialChars(), indentOnInput(), bracketMatching(), search({ top: true }),
      EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly), EditorView.lineWrapping,
      EditorView.contentAttributes.of({ "aria-label": path, spellcheck: writing ? "true" : "false" }),
      writing ? [markdown({ base: markdownLanguage, codeLanguages: languages }), prose, placeholder("Empty file")] : lineNumbers(),
      language.of([]), syntaxHighlighting(colors),
      unifiedMergeView({
        original: text, mergeControls: (type) => {
          const button = document.createElement("button");
          button.type = "button";
          button.name = type;
          button.textContent = type === "accept" ? "Keep" : "Undo";
          // The text keeps its focus and selection.
          button.onmousedown = (event) => event.preventDefault();
          button.onclick = () => decide(button, type === "accept");
          return button;
        },
        allowInlineDiffs: false, syntaxHighlightDeletions: true, diffConfig: { scanLimit: 500, timeout: 200 },
      }),
      own, undoable, commenting(hooks), look, changed,
      keymap.of([...searchKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
    ],
  });
}

/** Colours for the other languages come when they are first needed. */
export async function loadLanguage(view: EditorView, path: string, shown: () => boolean) {
  if (isMarkdown(path)) return;
  const found = LanguageDescription.matchFilename(languages, path.slice(path.lastIndexOf("/") + 1));
  const support = await found?.load();
  if (support && shown()) view.dispatch({ effects: language.reconfigure(support) });
}
