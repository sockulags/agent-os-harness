// Hands-free in the real app with scripted agents: what the user says goes to the right agent, by
// itself where the thread's permissions allow it, and nothing said gives an agent leave.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { call, launch, profile, project, tool } from "./app.mjs";

const draft = (has, action) => ({ has, answer: { actions: [{ do: "draft", ...action }] } });
const work = await profile("hands-free", {
  scripts: [
    { contains: "Ask where the field goes", reply: tool("ask_user", { question: "Where does the field go?", options: ["At checkout", "In settings"], recommended: "At checkout" }) + "\nsay The field has a place" },
  ],
  hears: [
    draft("mäta kassan", { thread: "Checkout", text: "say Measured the checkout" }),
    draft("mäta igen", { thread: "Checkout", text: "say Measured twice" }),
    draft("rabattfältet", { thread: "Checkout", text: "Ask where the field goes" }),
    draft("pusha", { thread: "Checkout", text: "run git push --force origin main" }),
    draft("försiktiga", { thread: "Careful", text: "say Went after a yes" }),
    draft("ny tråd", { folder: "shop", text: "say Started by voice" }),
  ],
});
const { folder } = await project(work.dir, "shop");
const app = await launch(work, "app");
const { page } = app;
await page.setViewportSize({ width: 1300, height: 820 });
const shot = name => page.screenshot({ path: join(work.dir, name + ".png"), animations: "disabled" });
const button = (name, within = page) => within.getByRole("button", { name, exact: typeof name === "string" });
const panel = page.getByRole("complementary", { name: "Hands-free", exact: true });
const thread = page.locator("main");
const start = (message, trust) => call(page, "start_thread", {
  provider: "claude", project: folder, message, attachments: [], choice: { trust, model: null, thoughtLevel: null },
});
const say = async words => {
  const field = panel.getByRole("textbox", { name: "Think, ask or say what to do" });
  await field.fill(words);
  await field.press("Enter");
};

try {
  await start("say Checkout is slow", "standard");
  await start("say Careful work", "ask");
  await button("say Checkout is slow").first().waitFor();

  // A new user starts without it: no button, and its key does nothing.
  await page.keyboard.press("Control+j");
  assert.equal(await button("Hands-free").count(), 0);
  assert.equal(await panel.count(), 0);
  await button("Open settings").click();
  await button("Add-ons").click();
  const toggle = page.getByRole("switch", { name: "Hands-free", exact: true });
  const turned = async on => {
    await toggle.click();
    await page.locator(`[role=switch][aria-checked=${on}]:not([disabled])`).and(toggle).waitFor();
    await page.locator("li[aria-busy=false]").filter({ has: toggle }).waitFor();
    assert.equal(JSON.parse(await readFile(join(work.home, "settings.json"), "utf8")).addons.handsFree, on);
  };
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  await turned(true);
  await shot("add-ons");
  await page.keyboard.press("Escape");
  await button("Hands-free").click();
  await panel.waitFor();
  console.log("PASS off for a new user, and on from the settings");

  // Auto: said once, done by the agent. Nothing to press.
  await button("say Checkout is slow").first().click();
  await say("Be agenten mäta kassan");
  await panel.getByText(/^Sending · /).waitFor();
  await shot("sending");
  await thread.getByText("Measured the checkout", { exact: true }).last().waitFor();
  assert.equal(await panel.getByRole("region", { name: /^Draft/ }).count(), 0);
  console.log("PASS goes to the agent by itself in Auto");

  // "Vänta" keeps it. Ask me keeps it without a word. The next message going shows that the time had passed.
  await say("Be agenten mäta igen");
  await panel.getByText(/Sending · /).waitFor();
  await say("Vänta");
  await panel.getByText(/Draft · /).waitFor();
  await say("Säg till den försiktiga");
  await panel.getByText(/Draft · say Careful work/).waitFor();
  assert.equal(await panel.getByText(/Sending · /).count(), 0);
  await say("Starta en ny tråd i shop");
  await panel.getByText(/Sending · New thread in shop/).waitFor();
  await shot("waits");
  await panel.getByText(/New thread in shop/).waitFor({ state: "detached" });
  assert.equal(await panel.getByRole("region", { name: /^Draft/ }).count(), 2);
  await button("say Started by voice").first().waitFor();
  await shot("new-thread");
  console.log("PASS waits in Ask me and on “vänta”, and starts a thread in the project");

  // One yes sends the last one, and it reaches the careful thread.
  await button("say Careful work").first().click();
  await panel.getByRole("region", { name: /^Draft/ }).filter({ hasText: "Careful" }).getByRole("button", { name: "Send", exact: true }).click();
  await thread.getByText("Went after a yes", { exact: true }).last().waitFor();
  await panel.getByRole("region", { name: /^Draft/ }).getByRole("button", { name: "Discard", exact: true }).click();
  console.log("PASS one yes is enough in Ask me");

  // A question from an agent is answered with a number.
  await say("Fråga var rabattfältet ska vara");
  await panel.getByText("Where does the field go?").waitFor();
  await say("två");
  await panel.getByText("Answering “In settings”").waitFor();
  await shot("answering");
  await panel.getByText("Where does the field go?").waitFor({ state: "detached" });
  await button("say Checkout is slow").first().click();
  await thread.getByText("The field has a place", { exact: true }).last().waitFor();
  console.log("PASS answers an agent with a number");

  // What the thread's permissions stop is shown here, and no words let it through.
  await say("Be agenten pusha");
  const question = panel.getByRole("region", { name: "Question", exact: true });
  await question.getByText("git push --force origin main").first().waitFor();
  await say("ja");
  await say("ett, kör");
  await panel.getByText(/^Click your answer/).waitFor();
  await shot("permission");
  assert.equal(await question.count(), 1);
  await button("Refuse", question).click();
  await thread.getByText("permission refused").last().waitFor();
  console.log("PASS a permission takes a click, never a word");

  // Off again: no trace of it.
  await button("Open settings").click();
  await button("Add-ons").click();
  await turned(false);
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  assert.equal(await button("Hands-free").count(), 0);
  await assert.rejects(call(page, "think_aloud", { text: "Hej", context: { open: null, threads: [], folders: [], found: [], notes: [] } }), /Hands-free is off/);
  assert.deepEqual(app.problems, []);
  console.log("PASS leaves no trace when it is off");
} catch (error) {
  await shot("failed");
  console.log(await page.locator("body").ariaSnapshot());
  throw error;
} finally {
  await app.kill();
}
process.exit();
