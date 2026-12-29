// Opens every view of the preview with each answer held back, lets them go one at a time and
// fails when one moves something that was already on the screen.
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const desktop = join(root, "apps/desktop");
const require = createRequire(join(process.env.PLAYWRIGHT_ROOT || root, "package.json"));
const { chromium } = require("playwright");
const { createServer } = await import(createRequire(join(desktop, "package.json")).resolve("vite").replace(/^(?=[A-Z]:)/, "file:///"));
const only = process.argv[2];
const SIZES = { wide: { width: 1300, height: 900 }, narrow: { width: 390, height: 844 } };
const thread = name => page => page.getByRole("button", { name }).first().click();
/** A figure tells its height only once it has loaded, so the first visit may move the thread. */
const again = page => page.reload().then(() => page.waitForFunction(() => window.previewHold));
const VIEWS = [
  ["start", ""], ["start without data", "empty"], ["start with a problem and an update", "broken&update"],
  ["thread", "thread=t20261208091500-a1b2c3d4"], ["thread with failures", "failures&thread=t20261208091500-a1b2c3d4"], ["thread with a plan", "plan&stuck&thread=t20261208091500-a1b2c3d4"],
  ["thread with a figure seen before", "visual&thread=lookup", again], ["thread with parts", "visual&thread=parts"], ["thread in a missing folder", "elsewhere&thread=t20261208091500-a1b2c3d4"], ["thread with media", "media&thread=t20261208091500-a1b2c3d4"], ["thread at a question", "live&thread=t20261208091500-a1b2c3d4"],
  ["project", "projects&thread=p1-chat"], ["thread in a project", "projects&thread=p1-codes"], ["project from the list", "projects", thread("Web shop"), ["wide"]],
  ["thread from the list", "", thread("Let customers save addresses at checkout"), ["wide"]],
  ...["settings", "providers", "skills", "addons", "permissions", "automations", "activity", "system"].map(page => ["page " + page, "page=" + page]),
];

const runs = VIEWS.filter(([title]) => !only || title.includes(only))
  .flatMap(([title, query, act, sizes = Object.keys(SIZES)]) => sizes.map(size => ({ title, query, act, size })));
if (!runs.length) throw Error(`No layout views match "${only}"`);

const server = await createServer({ root: desktop, configFile: join(desktop, "vite.config.ts"), server: { port: 5399, strictPort: false }, logLevel: "error" });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch();
/** Two frames: React has drawn and the browser has reported the shift. */
const settle = page => page.evaluate(async () => {
  const frame = () => new Promise(done => requestAnimationFrame(done));
  await frame(); await frame();
  await Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished.catch(() => {})));
  await frame(); await frame();
});
const drain = async page => {
  // Before React has drawn anything, no answer being awaited does not mean that all have come.
  while (!await page.evaluate(() => document.querySelector("#root > *"))) await page.evaluate(() => { window.previewHold.next(); return new Promise(requestAnimationFrame); });
  await page.waitForFunction(() => document.querySelector("#root > *") && window.previewHold.started > 5);
  const moved = [];
  for (;;) {
    await settle(page);
    const early = await page.evaluate(() => window.shifts.splice(0));
    const name = await page.evaluate(() => window.previewHold.next());
    if (early.length) moved.push(["(by itself)", early]);
    if (!name) {
      if (await page.evaluate(() => window.previewHold.started === window.previewHold.released)) return moved;
      await page.waitForFunction(() => window.previewHold.ready.length > 0);
      continue;
    }
    await settle(page);
    const shifts = await page.evaluate(() => window.shifts.splice(0));
    if (shifts.length) moved.push([name, shifts]);
  }
};
const report = [];
async function check({ title, query, act, size }) {
  const context = await browser.newContext({ viewport: SIZES[size], reducedMotion: "reduce" });
  context.setDefaultTimeout(20000);
  const page = await context.newPage();
  page.on("pageerror", error => report.push(`${title} (${size}): ${error}`));
  await page.addInitScript(() => {
    window.shifts = [];
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        const moved = entry.sources.map(({ node, previousRect: a, currentRect: b }) => {
        const element = node?.nodeType === 1 ? node : node?.parentElement;
        const text = (element?.getAttribute("aria-label") || element?.textContent || (/^(IMG|CANVAS|IFRAME|svg)$/.test(element?.tagName) && element.tagName) || "").trim().slice(0, 40);
        const box = rect => [rect.x, rect.y, rect.width, rect.height].map(Math.round).join(" ");
        return text && `${text}: ${box(a)} -> ${box(b)}`;
        }).filter(Boolean);
        // An empty box that moves is nothing anyone sees.
        if (moved.length) window.shifts.push(moved);
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto(base + "?hold&" + query);
  await page.waitForFunction(() => window.previewHold);
  const moved = await drain(page);
  if (act) {
    await act(page);
    // What the click itself changes is no surprise; what comes after it is.
    await settle(page);
    await page.evaluate(() => window.shifts.splice(0));
    if (act === again) moved.length = 0;
    moved.push(...await drain(page));
  }
  for (const [name, shifts] of moved) for (const shift of shifts) {
    report.push(`${title} (${size}): ${name} moved\n    ${shift.join("\n    ")}`);
  }
  await context.close();
}
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let run = runs.shift(); run; run = runs.shift()) await check(run);
}));
await browser.close();
await server.close();
console.log(report.sort().join("\n"));
console.log(report.length ? report.length + " moves" : "Nothing moved.");
process.exitCode = report.length ? 1 : 0;
