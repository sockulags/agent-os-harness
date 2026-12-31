// A project in the real app with scripted agents: its chat adds two repositories, starts a thread in
// each, hears when one asks and when both are done, and is archived and brought back.
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, create, tool, launch, profile, project } from "./app.mjs";

const NEWS = "News from this project's threads.";
const work = await profile("projects");
const shop = await project(work.dir, "shop");
const api = await project(work.dir, "api");
api.git("remote", "set-url", "origin", "https://github.com/example/api.git");
// The evidence may lie in a Git repository of its own.
const plain = await mkdtemp(join(tmpdir(), "harness-plain-"));

const chat = [
  tool("add_repository", { path: shop.folder }), tool("add_repository", { path: api.folder }),
  tool("add_repository", { path: plain }),
  tool("start_thread", { repository: "api", title: "Check discount codes", brief: create("codes.txt", "SUMMER 20") + "\nsay The API checks codes" }),
  tool("start_thread", { repository: "shop", title: "Add a discount field", brief: "Ask what an expired code should say" }),
  tool("write_project_memory", { text: "Prices are in SEK" }),
  "say I started one thread in each repository.",
].join("\n");
await work.script([
  // News that arrives together is one message, so the question may come with the other thread's end.
  { contains: "waits for the user's answer to:", reply: "say The shop thread asks you something." },
  { contains: NEWS, reply: "say A thread is done." },
  { contains: "Ask what an expired code should say", reply: tool("ask_user", { question: "Should an expired code say when it expired?", options: ["Yes", "No"], recommended: "Yes" }) + "\nsay The field is there" },
  { contains: "I want discount codes", reply: chat },
]);

/** Wide enough for the project's side beside the chat. */
const open = async name => {
  const started = await launch(work, name);
  await started.page.setViewportSize({ width: 1300, height: 850 });
  return started;
};
let app = await open("first");
const shot = name => app.page.screenshot({ path: join(work.dir, name + ".png"), animations: "disabled" });
const button = (name, within = app.page) => within.getByRole("button", { name, exact: typeof name === "string" });
const side = () => app.page.getByRole("complementary", { name: "Project", exact: true });
const list = () => app.page.getByRole("region", { name: "Projects" });
const send = async text => {
  const input = app.page.getByRole("textbox", { name: "Message", exact: true });
  await input.fill(text);
  await input.press("Enter");
};

try {
  await button("New project").click();
  await app.page.getByRole("textbox", { name: "Name" }).fill("Web shop");
  await app.page.getByRole("textbox", { name: "What it is about" }).fill("The shop and its API");
  await button("Create project").click();
  await button(/^Memory/, side()).waitFor();
  await shot("empty");
  await send("I want discount codes in the shop");
  await app.page.getByText("I started one thread in each repository.").waitFor();
  await button(/^Repositories 2/, side()).click();
  const overview = app.page.getByRole("dialog", { name: "Project overview" });
  for (const text of ["The shop and its API", "example/api", "Prices are in SEK"]) await overview.getByText(text).first().waitFor();
  await shot("overview");
  await button("Close the overview", overview).click();
  const { projects: [known] } = await call(app.page, "list_projects");
  assert.deepEqual(known.repositories.map(({ name, byAgent }) => [name, byAgent]), [["shop", true], ["api", true]], "a folder without Git is not added");
  console.log("PASS the chat adds repositories, starts threads and remembers");

  await app.page.getByText("The shop thread asks you something.").first().waitFor();
  await list().getByRole("img", { name: "1 waiting for you" }).waitFor();
  await shot("asks");
  await button("Add a discount field", side()).click();
  await button(/^Yes/).click();
  await app.page.getByText("The field is there").last().waitFor();
  await button("Back to Web shop").click();
  // The answer to the question ends the second thread's turn, which is news again.
  await app.page.getByText("A thread is done.").last().waitFor();
  await app.page.getByRole("button", { name: "Add a discount field · finished", exact: true }).waitFor();
  await app.page.waitForFunction(() => document.querySelectorAll('[data-kind="news"]').length >= 2);
  await list().getByRole("img", { name: "1 waiting for you" }).waitFor({ state: "detached" });
  assert.equal((await readFile(join(api.folder, "codes.txt"), "utf8")).trim(), "SUMMER 20");
  await shot("done");
  console.log("PASS news reaches the chat, and the user answers in the thread");

  const { meta: { id: codes } } = (await call(app.page, "list_threads")).find(({ meta }) => meta.title === "Check discount codes");
  await app.kill();
  assert.deepEqual(app.problems, []);
  await work.script([
    // The words the user writes in one thread come along to the next, so the receiver's rule stands first.
    { contains: "Handed over from", reply: create("dark.txt", "DARK") + "\nsay The shop has a dark look" },
    { contains: "hands over h1", reply: tool("start_thread", { repository: "shop", title: "Add a dark look", brief: "Do what the user asks", handoff: "h1" }) + "\nsay A new thread takes the dark look." },
    { contains: "a dark look for the shop", reply: tool("hand_off", { title: "Dark look", brief: "Stay clear of the codes" }) + "\nsay The codes are as they were." },
    { contains: "Winter codes too", reply: create("winter.txt", "WINTER 10") + "\nsay Winter codes work" },
    { contains: "Winter codes work", reply: "say Winter is done." },
    { contains: NEWS, reply: "say A thread is done." },
    { contains: "Add winter codes", reply: tool("message_thread", { thread: codes, message: "Winter codes too" }) + "\nsay The same thread goes on." },
  ]);
  app = await open("second");
  await list().getByRole("button", { name: /^Web shop/ }).click();
  await button(/^Memory 1/, side()).waitFor();
  const told = await app.page.locator('[data-kind="news"]').count();
  const rows = await call(app.page, "list_threads");
  assert.equal(rows.length, 3);
  await call(app.page, "archive_thread", { id: known.chat });
  assert.deepEqual([(await call(app.page, "list_projects")).projects, await call(app.page, "list_threads")], [[], []]);
  await call(app.page, "restore_thread", { id: known.chat });
  assert.equal((await call(app.page, "list_threads")).length, 3);
  await list().getByRole("button", { name: /^Web shop/ }).click();
  await side().getByText("Check discount codes").waitFor();
  assert.equal(await app.page.locator('[data-kind="news"]').count(), told, "a restart tells nothing twice");
  await send("Add winter codes");
  await app.page.getByText("Winter is done.").waitFor();
  assert.equal((await readFile(join(api.folder, "winter.txt"), "utf8")).trim(), "WINTER 10");
  assert.equal((await call(app.page, "list_threads")).length, 3);
  const squad = await call(app.page, "get_squad", { id: known.id });
  const assigned = squad.assignments.at(-1).members;
  assert.deepEqual(assigned.map(m => [m.role.task, m.thread]), [["Builder", codes]]);
  console.log("PASS a follow-up goes on in the finished thread with its suggested role");

  await button("Check discount codes", side()).click();
  // The chat and its message field stay until the thread has loaded.
  await app.page.getByRole("heading", { name: "Check discount codes", level: 1 }).waitFor();
  await send("The codes are fine. I also want a dark look for the shop");
  await app.page.getByText("The codes are as they were.").waitFor();
  await button("Open Add a dark look").click();
  await app.page.getByText("The shop has a dark look").first().waitFor();
  await app.page.getByText("> The codes are fine. I also want a dark look for the shop").waitFor();
  await shot("handed-to");
  await button("Back to Web shop").click();
  await app.page.getByText("A new thread takes the dark look.").first().waitFor();
  await button("Check discount codes · hands over “Dark look”").waitFor();
  await shot("handed-chat");
  await button("Check discount codes", side()).click();
  await button("Open Add a dark look").waitFor();
  await shot("handed-from");
  const { projects: [{ handoffs: [handoff] }] } = await call(app.page, "list_projects");
  const receiver = (await call(app.page, "list_threads")).find(({ meta }) => meta.title === "Add a dark look");
  assert.deepEqual([handoff.from, handoff.to], [codes, receiver.meta.id]);
  console.log("PASS a thread hands over work with the user's own words, and shows where it went");
  assert.deepEqual(app.problems, []);
  console.log("PASS a restart keeps the project, and archiving takes and returns all of it");
} catch (error) {
  await shot("failed");
  console.log(await app.page.locator("body").ariaSnapshot());
  throw error;
} finally {
  await app.kill();
}
process.exit();
