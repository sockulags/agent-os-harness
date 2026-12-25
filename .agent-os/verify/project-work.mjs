// What makes a project carry on by itself, in the real app with scripted agents: a thread moves in,
// files gather, a schedule writes to the chat, and one summary meets the user who was away.
import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { call, launch, profile, project } from "./app.mjs";

const tool = (name, args) => `Quietly: Call the tool ${name} of the MCP server named harness with arguments ${JSON.stringify(args)}`;
const work = await profile("project-work", {
  scripts: [
    { contains: "News from this project's threads.", reply: "say The price list is ready." },
    { contains: "Make a price list", reply: "Create a file named prices.csv containing exactly the text: item,price\nsay The price list is in `prices.csv`" },
    { contains: "Start the price list", reply: tool("start_thread", { repository: "shop", title: "Make a price list", brief: "Make a price list" }) + "\nsay I started a thread." },
    { contains: "Look at the open pull requests", reply: "say Nothing needs you today." },
  ],
});
const { folder } = await project(work.dir, "shop");
const settings = join(work.home, "settings.json");
// Every new visit counts as coming back.
await writeFile(settings, JSON.stringify({ ...JSON.parse(await readFile(settings, "utf8")), threads: { awayMinutes: 0 } }));
const app = await launch(work, "app");
const { page } = app;
await page.setViewportSize({ width: 1300, height: 900 });
const shot = name => page.screenshot({ path: join(work.dir, name + ".png"), animations: "disabled" });
const button = (name, within = page) => within.getByRole("button", { name, exact: typeof name === "string" });
const side = () => page.getByRole("complementary", { name: "Project", exact: true });
const part = name => side().getByRole("region", { name, exact: true });
const list = () => page.getByRole("region", { name: "Projects" });
const composer = () => page.getByRole("textbox", { name: "Message", exact: true });

try {
  await button("New project").click();
  await page.getByRole("textbox", { name: "Name" }).fill("Web shop");
  await button("Create project").click();
  await part("Files").getByText(/^None yet/).waitFor();
  const { projects: [{ id, chat }] } = await call(page, "list_projects");

  const single = await call(page, "start_thread", {
    provider: "claude", project: folder, message: "say Hello from a single thread", attachments: [], choice: { trust: "standard", model: null, thoughtLevel: null },
  });
  await page.getByRole("navigation", { name: "Threads" }).getByRole("button", { name: "say Hello from a single thread", exact: true }).click();
  await page.getByText("Hello from a single thread", { exact: true }).waitFor();
  await button("Send").waitFor();
  await button("More").click();
  await page.getByRole("menuitem", { name: "Move to project…" }).click();
  await shot("move");
  await button("Web shop", page.getByRole("dialog")).click();
  await button("Back to Web shop").click();
  await button("say Hello from a single thread", side()).waitFor();
  // Its repository came along.
  await part("Repositories").getByText("shop", { exact: true }).waitFor();
  const rows = await call(page, "list_threads");
  assert.deepEqual(rows.find(({ meta }) => meta.id === single).meta.member, { project: id, chat: false });
  console.log("PASS a single thread moves in with its history and repository");

  await part("Files").getByTestId("attach-input").setInputFiles({ name: "Logo.svg.txt", mimeType: "text/plain", buffer: Buffer.from("logo") });
  await part("Files").getByText("Logo.svg.txt").waitFor();
  assert.deepEqual(await readdir(join(work.home, "project-files", id)), ["Logo.svg.txt"]);
  await composer().fill("Start the price list");
  await composer().press("Enter");
  await part("Files").getByText("prices.csv").waitFor();
  await page.getByText("The price list is ready.").waitFor();
  await shot("files");
  console.log("PASS files from the user and from a thread gather in one place");

  // Another page and back is a new visit. In a low window the summary is longer than what fits.
  await page.setViewportSize({ width: 1300, height: 520 });
  await button("New thread").click();
  await button(/^Web shop/, list()).click();
  const summary = page.getByRole("region", { name: "While you were away" });
  await summary.getByText("Done", { exact: true }).waitFor();
  await summary.getByText(/The price list is in/).waitFor();
  await shot("away");
  assert.ok(await summary.getByText("While you were away").evaluate(title => {
    const { x, y } = title.getBoundingClientRect();
    return title.contains(document.elementFromPoint(x + 2, y + 2));
  }), "the summary starts in view");
  await button("Close the summary", summary).click();
  await page.setViewportSize({ width: 1300, height: 900 });
  await summary.waitFor({ state: "detached" });
  console.log("PASS one summary says what happened meanwhile");

  await button("New schedule", part("Schedules")).click();
  await page.getByLabel("What to write in the chat").fill("Look at the open pull requests");
  await button("Save schedule").click();
  await part("Schedules").getByText("Weekdays 08:00", { exact: false }).waitFor();
  await button("Run Look at the open pull requests now").click();
  await page.getByText("Nothing needs you today.").waitFor();
  const { schedules: [row] } = await call(page, "automations");
  assert.deepEqual([row.inProject, row.lastRun.thread, row.lastRun.problem], [id, chat, null]);
  await shot("schedule");
  assert.deepEqual(app.problems, []);
  console.log("PASS a schedule writes to the chat");
} catch (error) {
  await shot("failed");
  console.log(await page.locator("body").ariaSnapshot());
  throw error;
} finally {
  await app.kill();
}
process.exit();
