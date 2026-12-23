// The most common things a person does from the phone, on an emulated iPhone: see what goes on,
// answer, review a change, and start a thread. Everything there must be large enough for a finger.
import assert from "node:assert/strict";
import { join } from "node:path";
import { call, chromium, devices, launch, profile, project } from "./app.mjs";

const work = await profile("phone-work", {
  // The phone is paired from the start. phone.mjs does the pairing itself.
  remote: (port, device) => ({ enabled: true, port, address: "http://localhost:" + port, devices: [device] }),
  scripts: [
    { contains: "Why 12?", reply: "say It includes the fee" },
    { contains: "Fix the price", reply: "Create a file named price.txt containing exactly the text: price: 12\nsay Fixed" },
  ],
});
const { folder } = await project(work.dir);
const app = await launch(work, "app");
const safari = await chromium.launch();
const context = await safari.newContext({ ...devices["iPhone 15"] });
await context.addCookies([{ name: "harness_device", value: "key", url: work.address, httpOnly: true, sameSite: "Strict" }]);
await context.addInitScript(() => localStorage.setItem("harness.remote.proof", "proof"));
const phone = await context.newPage();
phone.setDefaultTimeout(15000);
const problems = [];
phone.on("pageerror", error => problems.push(String(error)));
const button = (name, within = phone) => within.getByRole("button", { name, exact: typeof name === "string" });
const start = (message, trust = "standard") => call(app.page, "start_thread", {
  provider: "claude", project: folder, message, attachments: [], choice: { trust, model: null, thoughtLevel: null },
});

/** Takes a picture, and checks that nothing is too wide or too small to hit. */
async function look(name) {
  await phone.screenshot({ path: join(work.dir, name + ".png"), animations: "disabled" });
  const wide = await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(wide <= 0, `${name} is ${wide} pixels too wide`);
  const small = await phone.evaluate(() => [...document.querySelectorAll("button, [role=button], [role=radio], select, textarea")].flatMap(element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    const hit = document.elementFromPoint(x + width / 2, y + height / 2);
    if (!hit || !element.contains(hit) || (width >= 32 && height >= 32)) return [];
    return [`${element.getAttribute("aria-label") ?? element.innerText} ${Math.round(width)}×${Math.round(height)}`];
  }));
  assert.deepEqual(small, [], name + " has buttons a finger misses");
}

try {
  // The long job keeps the project's folder, so the others get copies of their own.
  await start("say Long job\nwait");
  await start("Fix the price");
  await start("say Need you\nrun git push origin main", "ask");
  await phone.goto(work.address);

  // One look says what goes on, and one tap opens what waits.
  const now = phone.getByRole("region", { name: "Going on now" });
  await now.getByRole("button", { name: /say Need you.*Waits for your answer/s }).waitFor();
  await now.getByRole("button", { name: /say Long job/ }).waitFor();
  await look("start");
  await now.getByRole("button", { name: /say Need you/ }).tap();
  await phone.getByText("Allow the agent to run this?").waitFor();
  await look("question");
  await button("Refuse").tap();
  await phone.getByText("permission refused").waitFor();
  console.log("PASS see what goes on and answer");

  await button(/^Show threads/).tap();
  const list = phone.getByRole("navigation", { name: "Threads" });
  await list.waitFor();
  await look("threads");
  await button("Fix the price", list).tap();
  await button("Work overview").tap();
  await button(/^Changes/).first().tap();
  const review = phone.getByRole("dialog", { name: /^Review/ });
  await button(/^price\.txt/, review).tap();
  // The line itself, not its number.
  await review.getByText("price: 12", { exact: true }).tap();
  await phone.keyboard.type("Why 12?");
  await button("Save comment", review).tap();
  await look("review");
  await button("Send 1 comment", review).tap();
  await phone.getByText("It includes the fee", { exact: true }).waitFor();
  console.log("PASS review a change");

  if (await review.count()) await button("Close review", review).tap();
  await button(/^Show threads/).tap();
  await button("New thread").tap();
  const message = phone.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("First line");
  await message.press("End");
  await message.press("Enter");
  await phone.keyboard.type("say Second line");
  assert.equal(await message.inputValue(), "First line\nsay Second line", "Enter is a new line");
  await look("new");
  await button("Start thread").tap();
  await phone.getByText(/Second line/).first().waitFor();
  await button("Send").waitFor();
  await look("thread");
  assert.deepEqual([...problems, ...app.problems], []);
  console.log("PASS start a thread");
} catch (error) {
  await phone.screenshot({ path: join(work.dir, "failed.png") }).catch(() => {});
  console.log("On the phone:\n" + await phone.locator("body").innerText().catch(String));
  throw error;
} finally {
  await app.kill();
  await safari.close();
}
