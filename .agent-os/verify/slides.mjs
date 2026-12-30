// A presentation beside the conversation, in the real app with scripted agents: the user writes on
// a slide, comments on what is marked, settles what the agent changes, and presents.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { call, create, launch, profile, project } from "./app.mjs";

const DECK = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Launch</title>
<style>
  section { padding: 72px 88px; background: #f6f4ee; color: #17211d; font: 30px/1.4 sans-serif; }
  h1 { font-size: 84px; }
</style>
</head>
<body>
<section>
  <h1>Checkout &amp; cards</h1>
  <p>Plan for January</p>
  <img src="shop.svg" alt="Shop" width="120" height="80">
</section>
<section>
  <h1>Norway goes first</h1>
  <p>We start on 12 January.</p>
</section>
</body>
</html>
`;
const byHand = DECK.replace("Plan for January", "Plan for January and February");
const byAgent = byHand.replace("We start on 12 January.", "We start on 12 January, with our own orders.");

const work = await profile("slides", {
  scripts: [{ contains: "Who tries it first", reply: create("launch.slides.html", byAgent.replaceAll("\n", "␤")) + "\nsay We try it first." }],
});
const { folder, git } = await project(work.dir, "shop");
const file = join(folder, "launch.slides.html");
git("config", "core.autocrlf", "false");
await writeFile(file, DECK);
await writeFile(join(folder, "shop.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#1f6f54"/></svg>');
git("add", ".");
git("commit", "-qm", "Slides");
const app = await launch(work, "app");
const { page } = app;
await page.setViewportSize({ width: 1300, height: 820 });
const shot = name => page.screenshot({ path: join(work.dir, name + ".png"), animations: "disabled" });
const button = (name, within = page) => within.getByRole("button", { name, exact: true });
const pane = page.getByRole("complementary", { name: "File", exact: true });
const slide = number => pane.getByRole("region", { name: `Slide ${number}`, exact: true });
const drawn = number => slide(number).frameLocator("iframe");
const saved = () => pane.getByRole("status").getByText("Saved", { exact: true }).waitFor();
const holds = async text => assert.equal((await readFile(file, "utf8")).replaceAll("\r\n", "\n"), text);

try {
  await call(page, "start_thread", {
    provider: "claude", project: folder, message: "say See `launch.slides.html`.", attachments: [], choice: { trust: "standard", model: null, thoughtLevel: null },
  });
  // A row moves when its thread finishes, and a click in that moment is lost.
  await page.getByRole("region", { name: "Finished since last time" }).getByRole("button", { name: "say See `launch.slides.html`.", exact: true }).click();
  await button("launch.slides.html").click();

  // A new user starts without Slides, and the file is HTML like any other.
  await pane.locator(".cm-content").getByText("Plan for January").waitFor();
  assert.equal(await button("Present", pane).count(), 0);
  await button("Open settings").click();
  await button("Add-ons").click();
  const toggle = page.getByRole("switch", { name: "Slides", exact: true });
  const turned = async on => {
    await toggle.click();
    await page.locator(`[role=switch][aria-checked=${on}]:not([disabled])`).and(toggle).waitFor();
    await page.locator("li[aria-busy=false]").filter({ has: toggle }).waitFor();
    assert.equal(JSON.parse(await readFile(join(work.home, "settings.json"), "utf8")).addons.slides, on);
  };
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  await turned(true);
  assert.ok(await page.getByRole("dialog").evaluate(dialog => dialog.contains(document.activeElement)), "the slides took the keyboard from the settings");
  await turned(false);
  await turned(true);
  await shot("add-ons");
  await page.keyboard.press("Escape");
  // The closed window hands the keyboard back to its button.
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Open settings");
  await button("Present", pane).waitFor();
  console.log("PASS Slides is an add-on: nothing of it shows until it is turned on");
  await drawn(1).getByText("Plan for January").dblclick();
  await page.keyboard.press("End");
  await page.keyboard.type(" and February");
  await shot("write");
  await page.keyboard.press("Enter");
  await drawn(1).locator('img[src^="data:image/svg"]').waitFor();
  await page.keyboard.press("Control+s");
  await pane.getByRole("status").waitFor();
  await saved();
  await holds(byHand);
  assert.equal(git("diff", "--numstat"), "1\t1\tlaunch.slides.html");
  console.log("PASS what is written on a slide is all that changes in the project's file");

  await page.keyboard.press("ArrowRight");
  await drawn(2).getByText("We start on").click();
  await shot("mark");
  await button("Comment", slide(2)).click();
  await slide(2).getByRole("textbox", { name: "Comment", exact: true }).fill("Who tries it first?");
  await shot("comment");
  await page.keyboard.press("Enter");
  await slide(2).getByText("Changed", { exact: true }).waitFor();
  await drawn(2).getByText("with our own orders").waitFor();
  await button("Show before", slide(2)).click();
  await drawn(2).getByText("We start on 12 January.", { exact: true }).waitFor();
  await shot("before");
  await button("Undo", slide(2)).click();
  await slide(2).getByText("Changed", { exact: true }).waitFor({ state: "detached" });
  await saved();
  await holds(byHand);
  await page.keyboard.press("Control+z");
  await button("Keep", slide(2)).click();
  await saved();
  await holds(byAgent);
  console.log("PASS a comment changes its slide, and the change can be seen, undone and kept");

  await button("Present", pane).click();
  const show = page.getByRole("dialog", { name: "Presentation", exact: true });
  await show.waitFor();
  await page.keyboard.press("Home");
  await show.frameLocator("iframe").getByText("Checkout & cards").waitFor();
  await page.keyboard.press("ArrowRight");
  await show.frameLocator("iframe").getByText("Norway goes first").waitFor();
  await shot("present");
  await page.keyboard.press("Escape");
  await show.waitFor({ state: "detached" });
  console.log("PASS the slides show over the whole window and close again");

  assert.deepEqual(app.problems, []);
} catch (error) {
  await shot("failure").catch(() => {});
  throw error;
} finally {
  await app.kill();
}
