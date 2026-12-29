// A day's work in the real app with scripted agents: ask for a change, answer what the agent asks
// for, review it in two rounds and merge it. A crash in the middle must not lose the review.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { call, create, launch, profile, project, tool } from "./app.mjs";

const work = await profile("daily", { scripts: [
  { contains: "Say more here", reply: create("notes.txt", "second try") },
  { contains: "How many?\nTwenty", reply: "say Both answers are here" },
] });
// The agent's turn ends with the question open, as when the user is away.
const settings = join(work.home, "settings.json");
const saved = JSON.parse(await readFile(settings, "utf8"));
await writeFile(settings, JSON.stringify({ ...saved, gate: { ...saved.gate, questionWaitSeconds: 0 } }));
const { folder, git } = await project(work.dir);
git("switch", "-qc", "fix");
let app = await launch(work, "first");
const shot = name => app.page.screenshot({ path: join(work.dir, name + ".png"), animations: "disabled" });
const button = (name, within = app.page) => within.getByRole("button", { name, exact: typeof name === "string" });
const review = () => app.page.getByRole("dialog", { name: /^Review/ });

async function send(...lines) {
  const input = app.page.getByRole("textbox", { name: "Message", exact: true });
  await input.fill(lines.join("\n"));
  await input.press("Enter");
}

async function openReview() {
  // Changed files alone have no panel, so the menu leads to them.
  await button("More").click();
  await app.page.getByRole("menuitem", { name: "Review", exact: true }).click();
  await review().waitFor();
}

const pull = (head, state = "CLEAN") => ({
  number: 7, state: "OPEN", title: "Raise the price", body: "", baseRefName: "main", headRefName: "fix", headRefOid: head,
  isDraft: false, mergeStateStatus: state, reviewDecision: "", closingIssuesReferences: [], statusCheckRollup: [], isCrossRepository: false,
});
const github = pulls => work.github([
  { has: ["graphql"], out: String(pulls.length) },
  { has: ["pr", "list"], out: JSON.stringify(pulls) },
  { has: ["pr", "view"], out: JSON.stringify(pulls[0] ?? {}) },
  { has: ["PUT"], out: JSON.stringify({ merged: true }) },
]);

try {
  await github([]);
  await call(app.page, "start_thread", {
    provider: "claude", project: folder, message: "say Ready", attachments: [],
    choice: { trust: "ask", model: null, thoughtLevel: null },
  });
  await button("say Ready").click();

  // The agent asks before it changes a file and before it runs a command.
  await send(create("notes.txt", "first try"), "run git push origin fix", "say Changed");
  await app.page.locator("main").getByText("Allow the agent to change this?").waitFor();
  await assert.rejects(readFile(join(folder, "notes.txt")), { code: "ENOENT" }, "nothing is written before the answer");
  await shot("asks");
  await button("Allow").click();
  await app.page.locator("main").getByText("Allow the agent to run this?").waitFor();
  assert.equal(await readFile(join(folder, "notes.txt"), "utf8"), "first try");
  // A click this soon after the last answer is taken for a double click, a key is not.
  await button("Refuse").press("Enter");
  await app.page.getByText("permission refused").waitFor();
  console.log("PASS allow a change and refuse a command");

  // Several questions share one card. Put off, it leaves the chat free, and the answers arrive together.
  await send(tool("ask_user", { questions: [{ question: "Where?", options: ["Here", "There"], recommended: "Here" }, { question: "How many?" }] }), "say Asked");
  const questions = app.page.getByRole("group", { name: "Questions for you" });
  // As above, a key right after the last card.
  await button(/There/, questions).press("Enter");
  await questions.getByText("2 of 2").waitFor();
  await app.page.getByText("Asked", { exact: true }).waitFor();
  await button("Answer later", questions).press("Enter");
  await send("say The chat is free");
  await app.page.getByText("The chat is free", { exact: true }).waitFor();
  await button(/1 of 2 answered/).click();
  await questions.getByRole("textbox", { name: "Your answer" }).fill("Twenty");
  await shot("questions");
  await button("Send", questions).press("Enter");
  // The turn that asked has folded, and the answers with it.
  await app.page.getByText("You answered 2 questions").waitFor({ state: "attached" });
  await app.page.getByText("Both answers are here", { exact: true }).waitFor();
  console.log("PASS answer several questions on one card later");

  // First round: a comment on a line, and a crash before it is sent.
  await openReview();
  // The first file to read is open from the start.
  await button("Comment on line 1", review()).click();
  await app.page.keyboard.type("Say more here");
  await button("Save comment", review()).click();
  await review().getByText("No pull request yet.").waitFor();
  await shot("comment");
  await app.kill();
  assert.deepEqual(app.problems, []);
  app = await launch(work, "second");
  await button("say Ready").click();
  await openReview();
  await button("Send 1 comment", review()).click();
  await button("Go to the question", review()).waitFor();
  await shot("asks-behind");
  await button("Go to the question").click();
  await button("Allow").click();
  await app.page.getByText("write done").last().waitFor();
  console.log("PASS a comment survives a crash and reaches the agent");

  // Second round: only what is new, then the merge of exactly that.
  await openReview();
  await review().getByText("second try").first().waitFor();
  await shot("second-round");
  await button("Mark notes.txt as read", review()).click();
  await button("Mark notes.txt as not read", review()).waitFor();
  git("add", ".");
  git("commit", "-qm", "Add notes");
  const head = git("rev-parse", "HEAD");
  await github([pull(git("rev-parse", "main"))]);
  await button("Refresh review", review()).click();
  await button("Ask the agent to push", review()).waitFor();
  await github([pull(head)]);
  await button("Refresh review", review()).click();
  await button("Merge…", review()).click();
  // The pressed button is gone, and the dialog takes the focus again in the next frame. A key before that is lost.
  await button("Merge into main", review()).waitFor();
  await app.page.evaluate(() => new Promise(done => requestAnimationFrame(done)));
  // A click this fast is taken for a double click, a key is not.
  await button("Merge into main", review()).press("Enter");
  await review().getByText("#7 is merged into main.").waitFor();
  await shot("merged");
  const merges = (await work.asked()).filter(args => args.includes("PUT"));
  assert.equal(merges.length, 1);
  assert.ok(merges[0].includes("sha=" + head) && merges[0].includes("repos/example/shop/pulls/7/merge"));
  assert.deepEqual(app.problems, []);
  console.log("PASS a second round and a merge of what was read");
} catch (error) {
  await shot("failed");
  console.log(await app.page.locator("body").ariaSnapshot());
  throw error;
} finally {
  await app.kill();
}
process.exit();
