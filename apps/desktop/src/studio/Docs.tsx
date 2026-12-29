import { EditorContent, useEditor } from "@tiptap/react";
import { IconArrowBackUp, IconArrowForwardUp, IconBold, IconCode, IconColumnInsertRight, IconItalic, IconList, IconListNumbers, IconQuote, IconRowInsertBottom, IconStrikethrough, IconTable, IconTableOff, IconUnderline } from "@tabler/icons-react";
import { extensions } from "./rich";

export default function Docs({ body, change, locked }: { body: string; change(body: string): void; locked: boolean }) {
  const editor = useEditor({
    content: body, contentType: "markdown", extensions, editable: !locked,
    shouldRerenderOnTransaction: true,
    editorProps: { attributes: { "aria-label": "Document text", role: "textbox", "aria-multiline": "true" } },
    onUpdate: ({ editor }) => change(editor.getMarkdown()),
  });
  if (!editor) return null;
  const action = () => editor.chain().focus();
  const level = [1, 2, 3, 4, 5, 6].find(level => editor.isActive("heading", { level })) ?? 0;
  return <>
    {!locked && <div className="studio-tools">
      <button title="Undo" disabled={!editor.can().undo()} onClick={() => action().undo().run()}><IconArrowBackUp /></button>
      <button title="Redo" disabled={!editor.can().redo()} onClick={() => action().redo().run()}><IconArrowForwardUp /></button>
      <select aria-label="Text style" value={level} onChange={event => {
        const level = Number(event.target.value) as 1 | 2 | 3 | 4 | 5 | 6;
        if (level) action().setHeading({ level }).run();
        else action().setParagraph().run();
      }}>
        <option value={0}>Paragraph</option>
        {[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>Heading {n}</option>)}
      </select>
      <button title="Bold" aria-pressed={editor.isActive("bold")} onClick={() => action().toggleBold().run()}><IconBold /></button>
      <button title="Italic" aria-pressed={editor.isActive("italic")} onClick={() => action().toggleItalic().run()}><IconItalic /></button>
      <button title="Underline" aria-pressed={editor.isActive("underline")} onClick={() => action().toggleUnderline().run()}><IconUnderline /></button>
      <button title="Strikethrough" aria-pressed={editor.isActive("strike")} onClick={() => action().toggleStrike().run()}><IconStrikethrough /></button>
      <button title="Bullet list" aria-pressed={editor.isActive("bulletList")} onClick={() => action().toggleBulletList().run()}><IconList /></button>
      <button title="Numbered list" aria-pressed={editor.isActive("orderedList")} onClick={() => action().toggleOrderedList().run()}><IconListNumbers /></button>
      <button title="Quote" aria-pressed={editor.isActive("blockquote")} onClick={() => action().toggleBlockquote().run()}><IconQuote /></button>
      <button title="Code block" aria-pressed={editor.isActive("codeBlock")} onClick={() => action().toggleCodeBlock().run()}><IconCode /></button>
      {editor.isActive("table") ? <>
        <button title="Insert row" onClick={() => action().addRowAfter().run()}><IconRowInsertBottom /></button>
        <button title="Insert column" onClick={() => action().addColumnAfter().run()}><IconColumnInsertRight /></button>
        <button title="Delete table" onClick={() => action().deleteTable().run()}><IconTableOff /></button>
      </> : <button title="Insert table" onClick={() => action().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}><IconTable /></button>}
      <span className="ml-auto px-2 text-xs whitespace-nowrap text-muted-foreground">{editor.getText().match(/\S+/g)?.length ?? 0} words</span>
    </div>}
    <div className="studio-scroll">
      <EditorContent editor={editor} className="paper studio-prose" />
    </div>
  </>;
}
