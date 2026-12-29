import type { JSONContent } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { Document, ExternalHyperlink, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import { extensions } from "./rich";

function run(node: JSONContent, code: boolean) {
  const has = (name: string) => node.marks?.some(m => m.type === name);
  const text = new TextRun({
    text: node.text, bold: has("bold"), italics: has("italic"), strike: has("strike"),
    underline: has("underline") ? {} : undefined, break: node.type === "hardBreak" ? 1 : undefined,
    font: code || has("code") ? "Consolas" : undefined,
  });
  const href = node.marks?.find(m => m.type === "link")?.attrs?.href;
  return typeof href === "string" && /^(https?:\/\/|mailto:)/i.test(href)
    ? new ExternalHyperlink({ link: href, children: [text] }) : text;
}

const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];

function blocks(nodes: JSONContent[], indent = 0, prefix = ""): (Paragraph | Table)[] {
  return nodes.flatMap<Paragraph | Table>((node, index) => {
    const children = node.content ?? [];
    switch (node.type) {
      case "bulletList":
      case "orderedList":
        return children.flatMap((item, i) => blocks(item.content ?? [], indent + 1,
          node.type === "bulletList" ? "•  " : (i + Number(node.attrs?.start ?? 1)) + ".  "));
      case "blockquote":
        return blocks(children, indent + 1, "│  ");
      case "table":
        return new Table({
          width: { type: WidthType.PERCENTAGE, size: 100 },
          rows: children.map(row => new TableRow({
            children: (row.content ?? []).map(cell => new TableCell({
              children: blocks(cell.content ?? []),
              shading: cell.type === "tableHeader" ? { fill: "E0F1EE" } : undefined,
            })),
          })),
        });
      default:
        return new Paragraph({
          indent: { left: indent * 360 },
          spacing: { after: 160 },
          heading: node.type === "heading" ? headings[node.attrs?.level - 1] : undefined,
          children: [
            new TextRun(index ? "" : prefix),
            ...children.flatMap(child => child.text?.includes("\n")
              ? child.text.split("\n").map((text, i) => new TextRun({ text, break: i ? 1 : 0, font: "Consolas" }))
              : [run(child, node.type === "codeBlock")]),
          ],
        });
    }
  });
}

export function documentFile(body: string) {
  const tree = new MarkdownManager({ extensions }).parse(body);
  return Packer.toBlob(new Document({ sections: [{ children: blocks(tree.content ?? []) }] }));
}
