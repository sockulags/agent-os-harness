import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "../../apps/desktop/node_modules/vite/dist/node/index.js";

const source = process.env.PLAYWRIGHT_ROOT ?? join(process.env.APPDATA ?? "", "npm/node_modules/agent-video");
const { chromium } = createRequire(resolve(source, "package.json"))("playwright");
const root = resolve("apps/desktop");

// Exercise the real UI. Only replace IPC, with a delayed first launch and two histories.
function fixture(api, sample) {
  const view = (id, turns) => {
    const items = [];
    const at = "2026-03-17T19:12:28.000Z";
    for (let n = 0; n < turns; n++) {
      items.push({ type: "user", text: id + ": question " + n, at, attachments: [], steered: false },
        { type: "agent", text: "Answer " + n + " for " + id + ".\n\n- checked `Sidebar.tsx`\n- ran the tests\n\nThe width is now `clamp(next, MIN_WIDTH, MAX_WIDTH)`, so the layout no longer jumps.", at, media: [], diffs: [] });
    }
    return { ...sample, meta: { ...sample.meta, id, title: id }, items, turnRunning: id === "runningcase",
      interrupted: id === "resumecase", now: null, workers: [], plan: [], queued: [], subagents: [], graph: [] };
  };
  const views = Object.fromEntries(["shortcase", "longcase", "runningcase", "resumecase"].map(id =>
    [id, view(id, id === "longcase" ? 200 : 1)]));
  if (new URLSearchParams(location.search).has("many")) {
    delete views.runningcase;
    delete views.resumecase;
    for (let i = 0; i < 300; i++) views["other" + i] = view("other" + i, 1);
  }
  api.threadView = async id => structuredClone(views[id]);
  api.listThreads = async () => Object.values(views).map(({ meta }) =>
    ({ meta, status: "idle", questions: 0, lastActivity: meta.createdAt, older: false }));
  api.onOpenThread = open => { window.selectThread = open; return () => {}; };
  api.startThread = () => new Promise(resolve => { window.finish = () => resolve("shortcase"); });
  api.sendMessage = async (id, text) => { window.sent = { id, text, ms: performance.now() - window.started }; };
  api.pauseThread = () => new Promise(resolve => { window.paused = resolve; });
}

export async function measure() {
  const server = await createServer({ root, server: { host: "127.0.0.1", port: 0, strictPort: false }, logLevel: "error",
    plugins: [{ name: "latency-fixtures", enforce: "pre", transform(code, id) {
      if (id.endsWith("/src/preview.ts")) return code + "\n(" + fixture.toString() + ")(previewApi, SAMPLE_THREAD);";
    }}] });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1100, height: 780 } });
    await page.addInitScript(() => localStorage.clear());
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(15000);
    const url = server.resolvedUrls.local[0];
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
    const data = {};
    let i;
    const record = (key, value) => { if (i >= 3) (data[key] ??= []).push(value); };
    const next = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
    const message = page.getByLabel("Message", { exact: true });
    const select = async (id, marker) => page.evaluate(({ id, marker }) => new Promise(resolve => {
      const observer = new MutationObserver(() => {
        if (!document.body.textContent.includes(marker)) return;
        observer.disconnect();
        const dom = performance.now() - start;
        requestAnimationFrame(() => resolve([dom, performance.now() - start]));
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      const start = performance.now();
      window.selectThread(id);
    }), { id, marker });
    for (i = 0; i < 23; i++) {
      await page.goto(url);
      await message.fill("Start without waiting for status");
      await page.getByRole("button", { name: "Start thread", exact: true }).waitFor();
      await page.evaluate(() => {
        window.launch = new Promise(resolve => document.addEventListener("keydown", () => {
          const start = performance.now();
          const observer = new MutationObserver(() => {
            if (!document.querySelector('section [aria-label="Follow-up draft"]')?.closest("section").textContent.includes("Start without waiting for status")) return;
            observer.disconnect();
            const dom = performance.now() - start;
            requestAnimationFrame(() => resolve([dom, performance.now() - start]));
          });
          observer.observe(document.body, { childList: true, subtree: true });
        }, { capture: true, once: true }));
      });
      await page.keyboard.press("Enter");
      const [dom, frame] = await page.evaluate(() => window.launch);
      record("launchDom", dom);
      record("launchFrame", frame);
      await page.keyboard.type("Next");
      await page.evaluate(() => window.finish());
      await page.getByText("Answer 0 for shortcase.", { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => document.activeElement?.value), "Next");
      await message.fill("");
    }
    async function switches(many) {
      const prefix = many ? "many_" : "";
      await page.goto(url + "?thread=shortcase" + (many ? "&many" : ""));
      await page.getByText("Answer 0 for shortcase.", { exact: true }).waitFor();
      for (i = 0; i < 23; i++) {
        const before = await metrics();
        for (const [id, marker] of [["longcase", "Answer 199 for longcase."], ["shortcase", "Answer 0 for shortcase."]]) {
          const [dom, frame] = await select(id, marker);
          record(prefix + id + "Dom", dom);
          record(prefix + id + "Frame", frame);
          await page.getByText(marker, { exact: true }).waitFor();
          if (id === "longcase") {
            await message.click();
            await page.evaluate(() => {
              window.typed = new Promise(resolve => document.addEventListener("keydown", () => {
                const start = performance.now();
                requestAnimationFrame(() => resolve(performance.now() - start));
              }, { once: true, capture: true }));
            });
            await page.keyboard.press("x");
            record(prefix + "typing", await page.evaluate(() => window.typed));
            assert.equal(await message.inputValue(), "x");
            await page.keyboard.press("Backspace");
          }
          await next();
        }
        if (many) continue;
        const after = await metrics();
        record("taskMs", (after.TaskDuration - before.TaskDuration) * 1000);
        record("heapMiB", after.JSHeapUsedSize / 1048576);
      }
    }
    await switches(false);
    for (i = 0; i < 23; i++) {
      for (const kind of ["send", "resume", "stop"]) {
        const id = { send: "shortcase", resume: "resumecase", stop: "runningcase" }[kind];
        if (kind !== "send" || i) await select(id, "Answer 0 for " + id + ".");
        if (kind === "send") await message.fill("Continue");
        await page.evaluate(kind => {
          window.sent = null;
          document.addEventListener(kind === "send" ? "keydown" : "click", () => {
            window.started = performance.now();
            if (kind !== "stop") return;
            window.stopping = new Promise(resolve => {
              const observer = new MutationObserver(() => {
                if (!document.querySelector('button[aria-label="Stop"]:disabled')) return;
                observer.disconnect();
                resolve(performance.now() - window.started);
              });
              observer.observe(document.body, { attributes: true, subtree: true });
            });
          }, { once: true, capture: true });
        }, kind);
        if (kind === "send") await page.keyboard.press("Enter");
        else await page.getByRole("button", { name: kind === "stop" ? "Stop" : "Continue", exact: true }).click();
        if (kind === "stop") {
          record(kind, await page.evaluate(() => window.stopping));
          await page.evaluate(() => window.paused());
        } else {
          const sent = await page.evaluate(() => window.sent);
          assert.equal(sent.id, id);
          assert.ok(sent.text);
          record(kind, sent.ms);
        }
      }
    }
    await switches(true);
    assert.deepEqual(errors, []);
    return data;
  } finally {
    await browser?.close();
    await server.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await mkdir("target", { recursive: true });
  const result = await measure();
  await writeFile("target/browser-latency.json", JSON.stringify(result, null, 2));
  console.log(Object.keys(result));
}
