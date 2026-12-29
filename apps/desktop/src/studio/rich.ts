import { StarterKit } from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";

export const extensions = [
  StarterKit.configure({
    link: { openOnClick: false, autolink: false, linkOnPaste: false, isAllowedUri: href => /^(https?:\/\/|mailto:)/i.test(href) },
    trailingNode: false,
  }),
  TableKit,
  Markdown,
];
