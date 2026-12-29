// Run against the Vite preview. Only the provider response is scripted.
// PLAYWRIGHT_ROOT=/path/to/install node .agent-os/verify/studio.mjs http://localhost:5173 /path/to/output
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const { chromium } = createRequire(resolve(process.env.PLAYWRIGHT_ROOT || ".", "package.json"))("playwright");
const [, , url, dir] = process.argv;
assert.ok(url && dir && ["localhost", "127.0.0.1"].includes(new URL(url).hostname));
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const size = { width: 1440, height: 900 };
const video = !!process.env.RECORD;
const page = await browser.newPage({ viewport: size, recordVideo: video ? { dir, size } : undefined });
const startTime = Date.now();
const errors = [];
page.on("pageerror", e => errors.push(e.message));
const button = name => page.getByRole("button", { name, exact: true });
const field = name => page.getByLabel(name, { exact: true });
const pause = async (ms = 750) => { if (video) await page.waitForTimeout(ms); };
async function click(name) {
  console.log((Date.now() - startTime) / 1000, name);
  await button(name).hover();
  await pause(250);
  await button(name).click();
  await pause();
}
async function download(ext, name) {
  const saved = page.waitForEvent("download");
  await click("Export");
  if (name) await click(name);
  const file = await saved;
  assert.ok(file.suggestedFilename().endsWith("." + ext));
  await file.saveAs(join(dir, "coast." + ext));
}
try {
  const preview = page.waitForRequest(r => new URL(r.url()).pathname === "/src/preview.ts");
  await page.goto(url);
  await button("Docs").waitFor();
  await page.evaluate(async moduleUrl => {
    const { previewApi } = await import(moduleUrl);
    const start = previewApi.startThread;
    const view = previewApi.threadView;
    let reply;
    previewApi.startThread = async (provider, project, message) => {
      const request = /"request":"([^"]+)"/.exec(message)?.[1];
      if (!request || !message.includes("field notes")) throw Error("Missing editor context");
      reply = {
        request, title: "Coastal field notes", kind: "docs",
        body: "# Coastal field notes\n\nA season on the west coast\n\n## Low tide\n\nLook for small signs of life in the rock pools.\n\n- Sketch the waterline\n- Record shells and seaweed\n\n## On the next visit\n\nReturn at high tide and photograph the same stretch of shore.",
      };
      return start(provider, project, message);
    };
    previewApi.threadView = async id => {
      const original = await view(id);
      if (!reply) return original;
      return { ...original, items: [{ type: "agent", text: "```squad\n" + JSON.stringify(reply) + "\n```", media: [], diffs: [], at: new Date().toISOString() }] };
    };
  }, (await preview).url());
  await click("Docs");
  await page.locator(".tiptap").waitFor();
  await field("Ask the agent").pressSequentially("Write coastal field notes with two short sections.", { delay: video ? 38 : 0 });
  await pause();
  await click("Send draft and instructions");
  await button("Use proposal").waitFor();
  await pause(1400);
  await click("Use proposal");
  const paper = page.locator(".tiptap");
  assert.equal(await paper.locator("h2").count(), 2);
  await paper.locator("li").last().click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Measure the water temperature", { delay: video ? 52 : 0 });
  await pause();
  await download("docx", "Word (.docx)");
  await click("Document library");
  await click("Create slides from headings");
  assert.equal(await field("Slide title").inputValue(), "Coastal field notes");
  await pause(1200);
  await click("Slide 2");
  await field("Speaker notes").pressSequentially("Bring a sketchbook and thermometer.", { delay: video ? 42 : 0 });
  await click("Add slide");
  await field("Slide title").fill("Field kit");
  await field("Slide body").fill("Notebook, pencil and a tide chart");
  await pause();
  await page.getByTitle("Move earlier").click();
  await pause();
  await page.getByTitle("Undo", { exact: true }).click();
  await click("Slide 1");
  await field("Theme").selectOption("Ember");
  await pause();
  await field("Theme").selectOption("Ocean");
  await pause();
  await click("Present");
  for (let n = 0; n < 3; n++) {
    await pause(950);
    await page.keyboard.press("ArrowRight");
  }
  await pause();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "Presentation" }).waitFor({ state: "hidden" });
  await download("pptx", "PowerPoint (.pptx)");
  await click("Docs");
  await click("Document library");
  await click("Copy to MD");
  const md = field("Markdown source");
  assert.match(await md.inputValue(), /Measure the water temperature/);
  await md.focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n\n- [x] Record tide times\n- [ ] Pack the camera", { delay: video ? 45 : 0 });
  await click("Preview");
  await click("Split");
  await download("md");
  const text = await readFile(join(dir, "coast.md"), "utf8");
  assert.equal(text, await md.inputValue());
  await click("Close editor");
  await click("MD");
  assert.equal(await md.inputValue(), text);
  await pause(1200);
  if (!video) {
    await page.reload();
    await click("MD");
    assert.equal(await md.inputValue(), text);
    await page.emulateMedia({ colorScheme: "dark" });
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      for (const name of ["MD", "Docs", "Slides"]) {
        await page.locator('[aria-controls="thread-sidebar"][aria-expanded=false]').click();
        await click(name);
        await page.getByRole("region", { name: name + " editor" }).waitFor();
        assert.ok(await page.locator(".studio").evaluate(el => el.scrollWidth <= el.clientWidth));
        await page.screenshot({ path: join(dir, name + width + ".png") });
      }
    }
  }
  assert.deepEqual(errors, []);
  console.log("Editor walkthrough passed.");
} catch (error) {
  await page.screenshot({ path: join(dir, "failure.png") });
  console.error(errors);
  throw error;
} finally {
  await page.close();
  await browser.close();
}
