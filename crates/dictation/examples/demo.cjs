// Run the unmodified TinyASR live worker in Chromium on replay.rs inputs.
// node demo.cjs TINYASR_CHECKOUT sv recording.pcm ... > demo.jsonl
// Set PLAYWRIGHT_CORE to an installed playwright-core directory, and CHROME
// to the Chromium executable. Both the model files and audio stay local.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { readFileSync, existsSync } = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const [root, language, ...files] = process.argv.slice(2);
if (!["sv", "en"].includes(language) || !files.length) throw Error("Expected checkout, sv/en and 16 kHz mono s16le files");

const server = http.createServer((request, response) => {
  const name = request.url;
  if (!/^\/(web|models)\/[\w.-]+$/.test(name) || !existsSync(path.join(root, name))) {
    response.writeHead(404);
    response.end();
    return;
  }
  response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
  response.setHeader("Content-Type", name.endsWith(".html") ? "text/html" :
    name.endsWith(".js") ? "text/javascript" : "application/octet-stream");
  response.end(readFileSync(path.join(root, name)));
});

async function replay({ language, bytes }) {
  // Globals are supplied by web/index.html. Select an explicit language as
  // Squad does. Exclude downloads and model loading on both sides.
  const pcm = new Int16Array(Uint8Array.fromBase64(bytes).buffer);
  const x = Float32Array.from(pcm, n => n / 32768);
  const id = MODEL_OF[language];
  await getModel(id);
  return new Promise((resolve, reject) => {
    let first = null, stopped, pos = 0, updates = 0, maxLag = 0;
    const commits = [];
    function event({ data }) {
      const now = performance.now();
      if (data.type === "error") return reject(Error(data.text));
      for (const e of data.ev || []) {
        if (e.type === "partial" && (e.open.length || e.tail.length)) {
          first ??= now - started;
          updates++;
        }
        if (e.type === "replace") commits.length = 0;
        if ((e.type === "commit" || e.type === "replace") && e.words.length) {
          first ??= now - started;
          commits.push(e.words.map((word, i) => (i && !word.join ? " " : "") + word.text).join(""));
        }
      }
      if (data.type === "stopped") {
        worker.removeEventListener("message", event);
        resolve({ ms: x.length / 16, first, stop: now - stopped, total: now - started,
          maxLag, updates, text: commits.join(" ") });
      }
    }
    function send() {
      const end = Math.min(pos + 640, x.length);
      maxLag = Math.max(maxLag, performance.now() - started - end / 16);
      worker.postMessage({ type: "audio", x: x.slice(pos, end) });
      pos = end;
      if (pos === x.length) {
        stopped = performance.now();
        worker.postMessage({ type: "stop" });
      } else {
        setTimeout(send, started + Math.min(x.length, pos + 640) / 16 - performance.now());
      }
    }
    worker.addEventListener("message", event);
    worker.postMessage({ type: "start", file: MODELS[id].file, lang: language });
    const started = performance.now();
    setTimeout(send, Math.min(40, x.length / 16));
  });
}

server.listen(0, "127.0.0.1", async () => {
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME });
    const page = await browser.newPage();
    await page.goto("http://127.0.0.1:" + server.address().port + "/web/index.html");
    await page.waitForFunction(() => !document.getElementById("mic").disabled);
    console.error(await page.locator("#status").innerText());
    for (const file of files) {
      const bytes = readFileSync(file);
      if (!bytes.length || bytes.length % 2) throw Error("Invalid PCM file");
      const result = await page.evaluate(replay, { language, bytes: bytes.toString("base64") });
      console.log(JSON.stringify({ engine: "demo", clip: path.parse(file).name, ...result }));
    }
  } finally {
    await browser?.close();
    server.close();
  }
});
