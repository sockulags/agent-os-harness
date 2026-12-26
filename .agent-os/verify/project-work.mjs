// What makes a project carry on by itself, in the real app with scripted agents: a thread moves in,
// files gather, a schedule writes to the chat, and one summary meets the user who was away. The agent
// saves memory and schedules by itself, and the overview is where the user looks and removes.
import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { call, launch, profile, project, windows } from "./app.mjs";

const tool = (name, args) => `Quietly: Call the tool ${name} of the MCP server named harness with arguments ${JSON.stringify(args)}`;
const work = await profile("project-work", {
  scripts: [
    { contains: "News from this project's threads.", reply: "say The price list is ready." },
    { contains: "Make a price list", reply: "Create a file named prices.csv containing exactly the text: item,price\nsay The price list is in `prices.csv`" },
    { contains: "Start the price list", reply: tool("start_thread", { repository: "shop", title: "Make a price list", brief: "Make a price list" }) + "\nsay I started a thread." },
    { contains: "Always ship on Mondays", reply: [
      tool("write_project_memory", { text: "Ship on Mondays" }),
      tool("write_project_schedule", { message: "List what ships", time: "07:30", days: [1] }),
      "say I will remember it",
    ].join("\n") },
    { contains: "List what ships", reply: "say Two changes ship today" },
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
/** Opens everything the project has at one part, and leaves it open. */
const overview = page.getByRole("dialog", { name: "Project overview" });
const more = async name => {
  await button(new RegExp("^" + name), side()).click();
  return overview.getByRole("region", { name, exact: true });
};
const closeOverview = async () => {
  await button("Close the overview", overview).click();
  await overview.waitFor({ state: "detached" });
};
const list = () => page.getByRole("region", { name: "Projects" });
const composer = () => page.getByRole("textbox", { name: "Message", exact: true });

try {
  await button("New project").click();
  await page.getByRole("textbox", { name: "Name" }).fill("Web shop");
  await button("Create project").click();
  await part("Files").getByText(/^What the threads make gathers here/).waitFor();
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
  await (await more("Repositories")).getByText("example/shop", { exact: true }).waitFor();
  await closeOverview();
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

  const schedules = await more("Schedules");
  await button("New schedule", schedules).click();
  await page.getByLabel("What to write in the chat").fill("Look at the open pull requests");
  await button("Save schedule").click();
  await schedules.getByText("Weekdays 08:00", { exact: false }).waitFor();
  await button("Run Look at the open pull requests now").click();
  await closeOverview();
  await page.getByText("Nothing needs you today.").waitFor();
  const { schedules: [row] } = await call(page, "automations");
  assert.deepEqual([row.inProject, row.lastRun.thread, row.lastRun.problem], [id, chat, null]);
  await shot("schedule");
  console.log("PASS a schedule writes to the chat");

  await composer().fill("Always ship on Mondays");
  await composer().press("Enter");
  await page.getByText("I will remember it", { exact: true }).waitFor();
  await more("Memory");
  await overview.getByRole("button", { name: /^Ship on Mondays Saved by the agent/ }).waitFor();
  await overview.getByText("Mon 07:30", { exact: false }).getByText("Made by the agent", { exact: false }).waitFor();
  await shot("overview");
  await button("Run List what ships now", overview).click();
  // The run is marked as the agent's own words, not the user's.
  await page.getByText("Two changes ship today", { exact: true }).waitFor();
  await page.getByText("Scheduled: List what ships").waitFor();
  const remove = async (name, label = "Remove") => {
    await button(`${label} ${name}`, overview).click();
    // A tap this fast is taken for a double tap, a key is not.
    await button(`Confirm: ${label.toLowerCase()} ${name}`, overview).press("Enter");
    await button(`${label} ${name}`, overview).waitFor({ state: "detached" });
  };
  const file = overview.getByRole("button", { name: /^prices\.csv/ });
  if (windows) {
    // The desktop app gives a file its own window beside the overview.
    const [viewer] = await Promise.all([page.context().waitForEvent("page", { timeout: 15000 }), file.click()]);
    await viewer.getByRole("columnheader", { name: "price" }).waitFor({ timeout: 15000 });
  } else {
    // In a browser it opens over the overview, and closing it leaves the overview.
    for (const close of [viewer => button("Close", viewer).click(), () => page.keyboard.press("Escape")]) {
      await file.click();
      const viewer = page.getByRole("dialog", { name: /prices\.csv/ });
      await viewer.click({ position: { x: 60, y: 120 } });
      await viewer.getByRole("columnheader", { name: "price" }).waitFor();
      await close(viewer);
      await viewer.waitFor({ state: "detached" });
    }
  }
  assert.ok(await overview.isVisible(), "the overview stays");
  assert.match(await call(page, "project_prompt", { id }), /Files there now:\n- Logo\.svg\.txt\n/);
  await remove("Ship on Mondays");
  await remove("Logo.svg.txt", "Delete");
  await remove("prices.csv");
  assert.deepEqual(await readdir(join(work.home, "project-files", id)), []);
  const kept = (await call(page, "list_threads")).find(({ meta }) => meta.title === "Make a price list").meta.project;
  assert.ok((await readdir(kept)).includes("prices.csv"), "a file in a repository stays on disk");
  await overview.getByText("Everything the agent is told").click();
  await overview.getByText(/You lead this project in Harness/).waitFor();
  assert.deepEqual(app.problems, []);
  console.log("PASS the agent saves by itself, and the user looks it over and removes");
} catch (error) {
  await shot("failed");
  console.log(await page.locator("body").ariaSnapshot());
  throw error;
} finally {
  await app.kill();
}
process.exit();
