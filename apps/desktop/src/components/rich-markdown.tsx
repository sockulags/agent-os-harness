import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import "katex/dist/katex.min.css";

type Node = { type: string; value?: string; children?: Node[] };

// Only disclosure tags enter the HTML parser. Other raw markup stays visible as text.
function disclosures() {
  function visit(node: Node) {
    if (node.type === "raw") {
      node.value = node.value?.replace(/&|<(?!\/?(?:details|summary)\s*>|details\s+open\s*>)/gi, (ch) => ch === "&" ? "&amp;" : "&lt;");
    }
    node.children?.forEach(visit);
  }
  return visit;
}

const schema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    code: [["className", /^language-./, "math-inline", "math-display"]],
    details: ["open"],
  },
};

export default function RichMarkdown({ text, components }: { text: string; components: Components }) {
  const details = /<details\b/i.test(text);
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} components={components}
      rehypePlugins={details ? [disclosures, rehypeRaw, [rehypeSanitize, schema], rehypeKatex] : [rehypeKatex]}>
      {text}
    </ReactMarkdown>
  );
}
