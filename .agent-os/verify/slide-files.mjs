// What goes in and out of slides in the real app: a picture, a film, things moved by hand, the
// numbers of a chart, notes, another order, and the way to PowerPoint and PDF and back.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { call, launch, profile, project } from "./app.mjs";

const DECK = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Launch</title>
<style data-style="Mine">
  section { padding: 72px 88px; background: #f6f4ee; color: #17211d; font: 30px/1.4 sans-serif; }
  h1 { margin: 0; font-size: 84px; }
  figure { height: 400px; margin: 0; }
</style>
</head>
<body data-transition="fade">
<section>
  <h1>Checkout</h1>
  <p>Plan for January</p>
</section>
<section>
  <h1>Orders</h1>
  <figure data-chart="column">
    <table>
      <tr><th></th><th>Orders</th></tr>
      <tr><th>Norway</th><td>12</td></tr>
      <tr><th>Sweden</th><td>18</td></tr>
    </table>
  </figure>
</section>
</body>
</html>
`;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
/** One second of silence. */
const wav = () => {
  const head = Buffer.alloc(44);
  head.write("RIFF"); head.writeUInt32LE(8036, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(8000, 24); head.writeUInt32LE(8000, 28); head.writeUInt16LE(1, 32); head.writeUInt16LE(8, 34); head.write("data", 36); head.writeUInt32LE(8000, 40);
  return Buffer.concat([head, Buffer.alloc(8000, 128)]);
};

const work = await profile("slide-files", { settings: { addons: { slides: true } } });
const { folder, git } = await project(work.dir, "shop");
const file = join(folder, "launch.slides.html");
await writeFile(file, DECK);
git("add", ".");
git("commit", "-qm", "Slides");
const app = await launch(work, "app");
const { page } = app;
await page.setViewportSize({ width: 1300, height: 900 });
const shot = name => page.screenshot({ path: join(work.dir, name + ".png"), animations: "disabled" });
const button = (name, within = page) => within.getByRole("button", { name, exact: true });
const pane = page.getByRole("complementary", { name: "File", exact: true });
const slide = number => pane.getByRole("region", { name: `Slide ${number}`, exact: true });
const drawn = number => slide(number).frameLocator("iframe");
const status = text => pane.getByRole("status").getByText(text);
const saved = async () => { await page.keyboard.press("Control+s"); await status("Saved").first().waitFor(); return (await readFile(file, "utf8")).replaceAll("\r\n", "\n"); };
const put = async (name, type, data) => {
  const chooser = page.waitForEvent("filechooser");
  await button("Add picture, video or sound", slide(1)).click();
  await (await chooser).setFiles({ name, mimeType: type, buffer: data });
};

try {
  await call(page, "start_thread", {
    provider: "claude", project: folder, message: "say See `launch.slides.html`.", attachments: [], choice: { trust: "standard", model: null, thoughtLevel: null },
  });
  // A row moves when its thread finishes, and a click in that moment is lost.
  await page.getByRole("region", { name: "Finished since last time" }).getByRole("button", { name: "say See `launch.slides.html`.", exact: true }).click();
  await button("launch.slides.html").click();

  await put("Shop front.png", "image/png", PNG);
  await drawn(1).locator('img[src^="data:image/png"][data-squad-picked]').waitFor();
  await put("Bell.wav", "audio/wav", wav());
  await drawn(1).locator("[data-squad-sound][data-squad-picked]").waitFor();
  assert.deepEqual(await readFile(join(folder, "launch-media", "Shop-front.png")), PNG);
  await drawn(1).getByText("Plan for January").click();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  const moved = await saved();
  assert.match(moved, /<p style="translate: 10px 10px">Plan for January<\/p>/);
  assert.match(moved, /<img src="launch-media\/Shop-front\.png" alt="" style="[^"]+">/);
  assert.match(moved, /<audio src="launch-media\/Bell\.wav" controls style="[^"]+"><\/audio>/);
  await shot("placed");
  console.log("PASS pictures and sound land beside the slides, and things move by hand");

  await slide(1).getByRole("textbox", { name: "Notes", exact: true }).fill("Say hello first.");
  await button("Next slide", slide(1)).click();
  assert.match(await saved(), /<aside data-notes hidden>\s*<p>Say hello first\.<\/p>/);
  await drawn(2).locator("svg").first().dblclick();
  await slide(2).getByRole("textbox", { name: "Sweden, Orders", exact: true }).fill("25");
  await drawn(2).locator("svg").getByText("25", { exact: true }).first().waitFor();
  await shot("numbers");
  await button("Done", slide(2)).click();
  assert.match(await saved(), /<th>Sweden<\/th><td>25<\/td>/);
  console.log("PASS notes and the numbers of a chart are kept in the file");

  const more = async (label, item) => { await button(label, pane).click(); await page.getByRole("menuitem", { name: item, exact: true }).click(); };
  const styles = join(work.home, "slide-styles");
  await more("More for slide 2", "Save as style");
  await pane.getByRole("textbox", { name: "Name of the style", exact: true }).fill("Our shop");
  await button("Save", pane).click();
  await status("Saved as the style Our shop.").waitFor();
  const box = page.getByRole("textbox", { name: "Message", exact: true });
  await box.fill(`Call the tool save_slide_style of the MCP server named harness with arguments ${JSON.stringify({ path: "launch.slides.html", name: "Board" })}`);
  await box.press("Enter");
  await page.getByText("saved 1 slide style").first().waitFor();
  for (const name of ["Our shop", "Board"]) {
    const text = await readFile(join(styles, `${name}.slides.html`), "utf8");
    assert.ok(text.includes(`<style data-style="${name}">`) && text.includes('<img src="data:image/png;base64,'));
  }
  await more("More for slide 2", "Change style");
  const style = name => pane.getByRole("radio", { name, exact: true });
  await style("Board").waitFor();
  await style("Squad").click();
  await shot("styles");
  await button("Use this style", pane).click();
  await status("The style is now Squad.").waitFor();
  assert.match(await saved(), /<style data-style="Squad">/);
  await button("Undo", pane).first().click();
  assert.match(await saved(), /<style data-style="Mine">/);
  console.log("PASS a deck is saved as a style, by hand and by the agent, and slides change style");

  await button("All slides", slide(2)).click();
  await pane.getByRole("group", { name: "All slides", exact: true }).waitFor();
  await shot("overview");
  await page.keyboard.press("Control+ArrowLeft");
  await page.keyboard.press("Enter");
  await drawn(1).getByText("Orders", { exact: true }).first().waitFor();
  assert.ok((text => text.indexOf("<h1>Orders") < text.indexOf("<h1>Checkout"))(await saved()));
  console.log("PASS slides change places in the overview");

  const save = async kind => { await button("Export", pane).click(); await page.getByRole("menuitem", { name: kind, exact: true }).click(); };
  await save("PowerPoint");
  await status("Saved as launch.pptx").waitFor();
  assert.equal((await readFile(join(folder, "launch.pptx"))).subarray(0, 2).toString(), "PK");
  // The print window is the system's own, which nobody can answer here.
  await page.evaluate(() => { window.print = () => { window.printed = document.querySelectorAll(".slides-to-print iframe").length; window.dispatchEvent(new Event("afterprint")); }; });
  await save("PDF");
  await page.waitForFunction(() => window.printed === 2);
  await shot("exported");
  console.log("PASS the slides become a PowerPoint file, and pages to print as a PDF");

  await page.keyboard.press("Control+p");
  await pane.getByRole("textbox").fill("launch.pptx");
  await pane.getByText("launch.pptx", { exact: true }).click();
  await button("Make new slides", pane).click();
  await drawn(1).getByText("Orders", { exact: true }).first().waitFor();
  await button("Next slide", slide(1)).click();
  await drawn(2).getByText("Plan for January").waitFor();
  assert.equal(await slide(2).getByRole("textbox", { name: "Notes", exact: true }).inputValue(), "Say hello first.");
  await drawn(2).locator("[data-squad-sound]").waitFor();
  assert.ok(existsSync(join(folder, "launch-2.slides.html")));
  await shot("opened");
  console.log("PASS a PowerPoint file opens as slides, with its notes and sound");

  assert.deepEqual(app.problems, []);
} catch (error) {
  await shot("failure").catch(() => {});
  throw error;
} finally {
  await app.kill();
}
