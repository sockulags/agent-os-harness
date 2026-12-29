// A file beside the conversation, in the real app with scripted agents: the user writes in it,
// comments on marked text, and sees what the agents change in the same file.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { call, create, launch, profile, project, tool } from "./app.mjs";

const PLAN = "# Launch plan\r\n\r\n- [ ] Turn it on for one country.\r\n- [x] Test the card payments.\r\n\r\n![Shop](shop.png)\r\n\r\nWe go back if orders fail.\r\n";
const byHand = PLAN.replace("card payments", "card and invoice payments");
const byClaude = byHand.replace("one country", "Norway on 12 January");
const byCodex = byClaude.replace("if orders fail", "if more than 2 % of the orders fail");
const script = text => text.replaceAll("\r\n", "␤");

const work = await profile("files", {
  scripts: [
    { contains: "Report these worker results", reply: tool("accept_worker", { id: "w1" }) + "\nsay Codex named the limit." },
    { contains: "Name the limit in plan.md", reply: create("plan.md", script(byCodex)) + "\nsay Done" },
    { contains: "@Codex say how many", reply: [
      tool("delegate", { role: "builder", provider: "codex", title: "Name the limit", brief: "Name the limit in plan.md" }),
      "say Codex is on it.",
    ].join("\n") },
    { contains: "Which country", reply: create("plan.md", script(byClaude)) + "\nsay Norway, from 12 January. It stands in `plan.md:3`." },
  ],
});
const { folder, git } = await project(work.dir, "shop");
const plan = join(folder, "plan.md");
git("config", "core.autocrlf", "false");
await writeFile(plan, PLAN);
git("add", ".");
git("commit", "-qm", "Plan");
const app = await launch(work, "app");
const { page } = app;
await page.setViewportSize({ width: 1300, height: 820 });
const shot = name => page.screenshot({ path: join(work.dir, name + ".png"), animations: "disabled" });
const button = (name, within = page) => within.getByRole("button", { name, exact: typeof name === "string" });
const pane = page.getByRole("complementary", { name: "File", exact: true });
const line = text => pane.locator(".cm-line", { hasText: text });
const saved = () => pane.getByRole("status").getByText("Saved", { exact: true }).waitFor();
const normal = text => text.replaceAll("\r\n", "\n");
/** Marks words by their place on the screen, the way a pointer does. */
async function mark(words) {
  const box = await line(words).evaluate((node, words) => {
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let text = walk.nextNode(); text; text = walk.nextNode()) {
      const at = text.data.indexOf(words);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + words.length);
      const { left, right, top, bottom } = range.getBoundingClientRect();
      return { left, right, y: (top + bottom) / 2 };
    }
  }, words);
  await page.mouse.move(box.left + 1, box.y);
  await page.mouse.down();
  await page.mouse.move(box.right - 1, box.y, { steps: 6 });
  await page.mouse.up();
}
const comment = () => pane.getByRole("textbox", { name: "Comment", exact: true });

try {
  const id = await call(page, "start_thread", {
    provider: "claude", project: folder, message: "say The plan is in `plan.md`.", attachments: [], choice: { trust: "standard", model: null, thoughtLevel: null },
  });
  assert.ok(id);
  // A row moves when its thread finishes, and a click in that moment is lost.
  await page.getByRole("region", { name: "Finished since last time" }).getByRole("button", { name: "say The plan is in `plan.md`.", exact: true }).click();
  await button("plan.md").click();
  await line("Test the card").waitFor();
  await line("Test the card").click();
  await page.keyboard.press("Home");
  for (let i = 0; i < "- [x] Test the card".length; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.type(" and invoice");
  await page.keyboard.press("Control+s");
  await saved();
  assert.equal(await readFile(plan, "utf8"), byHand);
  assert.equal(git("diff", "--numstat"), "1\t1\tplan.md");
  await shot("write");
  console.log("PASS what is written by hand is all that changes in the project's file");

  await mark("one country");
  await button("Comment", pane).click();
  await comment().fill("Which country, and when?");
  await shot("comment");
  await comment().press("Enter");
  await pane.getByText("1 change").waitFor();
  await page.getByText("Norway, from 12 January.").waitFor();
  await shot("change");
  assert.match(await pane.locator(".cm-deletedChunk").innerText(), /one country/);
  await button("Undo", pane).click();
  await pane.getByText("1 change").waitFor({ state: "detached" });
  await saved();
  assert.equal(normal(await readFile(plan, "utf8")), normal(byHand));
  await page.keyboard.press("Control+z");
  await pane.getByText("1 change").waitFor();
  await button("Keep all", pane).click();
  await saved();
  assert.equal(normal(await readFile(plan, "utf8")), normal(byClaude));
  console.log("PASS a comment changes the file in place, and the change can be undone and kept");

  await mark("orders fail");
  await button("Comment", pane).click();
  await comment().pressSequentially("@Co");
  await pane.getByRole("option", { name: /Codex/ }).waitFor();
  await comment().press("Enter");
  await comment().pressSequentially("say how many");
  await shot("mention");
  await comment().press("Enter");
  await pane.getByText("1 change").waitFor();
  // The user can write while an agent's change waits to be looked at.
  await line("Launch plan").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" 2027");
  await saved();
  await pane.getByText("1 change").waitFor();
  assert.equal(normal(await readFile(plan, "utf8")), normal(byCodex).replace("Launch plan", "Launch plan 2027"));
  await shot("codex");
  console.log("PASS @Codex gets the work, and the user goes on writing");

  assert.deepEqual(app.problems, []);
} catch (error) {
  await shot("failure").catch(() => {});
  throw error;
} finally {
  await app.kill();
}
