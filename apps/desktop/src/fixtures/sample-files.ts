import { sampleHandsFree } from "./sample-hands-free";
import type { SlidesCalls } from "../addons/slides/calls";
import type { FilesApi } from "../files/buffer";
import { toBase64 } from "../addons/slides/import/baked";
import { partnerTalk } from "./sample-pptx";

const DECK = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Launch plan</title>
<style>
  :root { --ink: #17211d; --leaf: #1f6f54; }
  section { box-sizing: border-box; padding: 72px 88px; background: #f6f4ee; color: var(--ink); font: 30px/1.4 system-ui, sans-serif; }
  h1 { margin: 190px 0 24px; font-size: 84px; line-height: 1.04; letter-spacing: -0.03em; max-width: 14ch; }
  h2 { margin: 0 0 56px; font-size: 52px; letter-spacing: -0.02em; }
  .steps { display: grid; grid-template-columns: repeat(3, 1fr); gap: 32px; }
  .steps div { border-top: 4px solid var(--leaf); padding-top: 24px; }
  .steps strong { display: block; font-size: 36px; }
</style>
</head>
<body data-transition="fade">

<section>
  <h1>The new checkout opens in three steps</h1>
  <p>Plan for January</p>
</section>

<section>
  <h2>Norway goes first</h2>
  <div class="steps">
    <div data-step="1"><strong>5 January</strong><p>Our own orders &amp; staff</p></div>
    <div data-step="2" data-enter="rise"><strong>12 January</strong><p>Norway</p></div>
    <div data-step="2"><strong>19 January</strong><p>Everyone</p></div>
  </div>
</section>

<section>
  <h2>We go back if orders fail</h2>
  <p>The old checkout stays ready. We switch back when more than <b>2 %</b> of the orders fail.</p>
</section>

</body>
</html>
`;

const STYLES = "/home/you/.harness/slide-styles/";
const styleFile = (name: string) => `${STYLES}${name}.slides.html`;
const named = (text: string, name: string) => text.replace(/data-style="[^"]*"/, `data-style="${name}"`);

export const SAMPLE_FILES: Record<string, string> = {
  "docs/launch-plan.md": "# Launch plan\n\nWe open the new checkout in three steps.\n\n## Steps\n\n1. Turn it on for our own orders.\n2. Turn it on for one country.\n3. Turn it on for everyone.\n\n| Country | Start |\n| --- | --- |\n| Norway | 12 January |\n| Sweden | 19 January |\n\nWe go back to the old checkout if more than **2 %** of the orders fail.\n",
  "docs/launch.slides.html": DECK,
  "README.md": "# My store\n\nA small shop.\n",
  "src/forms/serialize.ts": "export function serialize(form: FormData) {\n  return [...form.entries()]\n    .filter(([name]) => name !== \"promoCode\")\n    .map(([name, value]) => [name, String(value)]);\n}\n",
  "src/forms/serialize.test.ts": "import { serialize } from \"./serialize\";\n",
};

/** Files in memory that behave as those on disk. `write` changes one as an agent does. */
export function sampleFiles(changed: (id: string) => void = () => undefined, contents: Record<string, string> = { ...SAMPLE_FILES, "docs/partner-talk.pptx": toBase64(partnerTalk()) }) {
  // The contents are their own stamp: equal text is the same file.
  const read = async (_id: string, path: string) => {
    const text = contents[path];
    if (text === undefined) throw new Error(`There is no file named ${path} in the thread's folder.`);
    return { path, text, stamp: text };
  };
  const free = (path: string) => {
    let name = path;
    for (let count = 2; contents[name] !== undefined; count++) name = path.replace(/(\.\w+)$/, `-${count}$1`);
    return name;
  };
  const added = new Map<string, Blob>();
  const slides: SlidesCalls = {
    presentation: async (id, path) => (await read(id, path)).text,
    create: async (_id, path, text) => {
      if (contents[path] !== undefined) throw new Error(`There is already a file named ${path}.`);
      contents[path] = text;
      return path;
    },
    styles: async () => Object.keys(contents).filter((path) => path.startsWith(STYLES)).sort()
      .map((path) => ({ name: path.slice(STYLES.length, -".slides.html".length), path, text: contents[path]! })),
    saveStyle: async (id, path, name, replace) => {
      if (contents[styleFile(name)] !== undefined && !replace) throw new Error(`There is already a style named ${name}.`);
      return slides.setStyle(name, named((await read(id, path)).text, name));
    },
    setStyle: async (name, text) => {
      const path = styleFile(name);
      const before = contents[path] ?? null;
      if (text === null) delete contents[path];
      else contents[path] = text;
      return before;
    },
    renameStyle: async (name, to) => {
      if (contents[styleFile(to)] !== undefined) throw new Error(`There is already a style named ${to}.`);
      const text = await slides.setStyle(name, null);
      await slides.setStyle(to, named(text!, to));
    },
  };
  const files: FilesApi = {
    addons: { slides, handsFree: sampleHandsFree },
    list: async () => Object.keys(contents).filter((path) => !path.startsWith(STYLES)).sort(),
    read,
    picture: async (_id, path) => {
      const data = added.get(path);
      return data ? `data:${data.type || `image/${path.endsWith("svg") ? "svg+xml" : "png"}`};base64,${btoa(Array.from(new Uint8Array(await data.arrayBuffer()), (byte) => String.fromCharCode(byte)).join(""))}` : "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
    },
    put: async (_id, path, data) => { const name = free(path); contents[name] = ""; added.set(name, data); return name; },
    play: async (_id, path) => `/media?path=${encodeURIComponent(path)}`,
    save: async (id, path, text, stamp) => {
      const file = await read(id, path);
      if (file.stamp !== stamp) return { kind: "changed", file };
      contents[path] = text;
      return { kind: "saved", stamp: text };
    },
  };
  return Object.assign(files, { contents, write(id: string, path: string, text: string) { contents[path] = text; changed(id); } });
}
