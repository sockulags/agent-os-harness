import type { FilesApi } from "../files/buffer";

export const SAMPLE_FILES: Record<string, string> = {
  "docs/launch-plan.md": "# Launch plan\n\nWe open the new checkout in three steps.\n\n## Steps\n\n1. Turn it on for our own orders.\n2. Turn it on for one country.\n3. Turn it on for everyone.\n\n| Country | Start |\n| --- | --- |\n| Norway | 12 January |\n| Sweden | 19 January |\n\nWe go back to the old checkout if more than **2 %** of the orders fail.\n",
  "README.md": "# My store\n\nA small shop.\n",
  "src/forms/serialize.ts": "export function serialize(form: FormData) {\n  return [...form.entries()]\n    .filter(([name]) => name !== \"promoCode\")\n    .map(([name, value]) => [name, String(value)]);\n}\n",
  "src/forms/serialize.test.ts": "import { serialize } from \"./serialize\";\n",
};

/** Files in memory that behave as those on disk. `write` changes one as an agent does. */
export function sampleFiles(changed: (id: string) => void = () => undefined, contents: Record<string, string> = { ...SAMPLE_FILES }) {
  // The contents are their own stamp: equal text is the same file.
  const read = async (_id: string, path: string) => {
    const text = contents[path];
    if (text === undefined) throw new Error(`There is no file named ${path} in the thread's folder.`);
    return { path, text, stamp: text };
  };
  const files: FilesApi = {
    list: async () => Object.keys(contents).sort(),
    read,
    save: async (id, path, text, stamp) => {
      const file = await read(id, path);
      if (file.stamp !== stamp) return { kind: "changed", file };
      contents[path] = text;
      return { kind: "saved", stamp: text };
    },
  };
  return Object.assign(files, { contents, write(id: string, path: string, text: string) { contents[path] = text; changed(id); } });
}
