import defaults from "../../../../crates/core/src/render.css?raw";
import bridge from "../../src-tauri/src/render-bridge.js?raw";
import type { ThreadView } from "../contracts/ThreadView";
import { SAMPLE_THREAD } from "./sample-thread";

const bars = [["Before", 86], ["After", 32]] as const;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><script>${bridge}</script>
<style>${defaults}
body{display:grid;gap:12px;padding:4px 0;font-size:15px;line-height:1.5}
.row{display:grid;grid-template-columns:3.5em minmax(0,1fr) 3.5em;gap:1em;align-items:center}
.track{height:9px;border-radius:6px;background:color-mix(in srgb,var(--foreground) 9%,transparent)}
.track div{height:100%;border-radius:inherit}
b{text-align:right;font-weight:600;font-variant-numeric:tabular-nums}
small{font-size:13px;color:var(--muted-foreground)}</style></head><body>
${bars.map(([label, n], i) => `<div class="row"><span>${label}</span><div class="track"><div style="width:${n}%;background:${i === 0 ? "var(--muted-foreground)" : "var(--chart-1)"}"></div></div><b>${n} ms</b></div>`).join("")}
<small>Median of 20 requests per run · Example data</small></body></html>`;
export const renderExample = "data:text/html;charset=utf-8," + encodeURIComponent(html);

export function visualThread(id = "lookup"): ThreadView {
  const at = SAMPLE_THREAD.meta.createdAt;
  return {
    ...SAMPLE_THREAD,
    turnRunning: false, now: null, turnStartedAt: null, workers: [], subagents: [], plan: [],
    run: { ...SAMPLE_THREAD.run, run: "lookup", phase: "ended", stage: "investigation", stages: ["investigation"], journey: "something-new", acceptance: "Explain the change in median latency" },
    meta: { ...SAMPLE_THREAD.meta, id, title: "Where does the lookup spend its time?" },
    items: [
      { type: "user", at, text: "Show me how caching affects lookup time.", steered: false, attachments: [] },
      { type: "agent", at, diffs: [], media: [], text: "### How requests flow\n\n```mermaid\nflowchart LR\nA[Request] --> B{Cached?}\nB -->|Yes| C[Response]\nB -->|No| D[Lookup] --> C\n```" },
      { type: "agent", at, diffs: [], media: [], text: '### Cache coverage\n\n```svg\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 54"><title>Eight in ten lookups hit the cache</title><rect x="0" y="4" width="640" height="9" rx="5" fill="var(--border)"/><rect x="0" y="4" width="512" height="9" rx="5" fill="var(--chart-1)"/><text x="0" y="40" font-family="system-ui, sans-serif" font-size="14" fill="currentColor">80% served from cache</text></svg>\n```' },
      { type: "render", id: "comparison", title: "Lookup time", height: 150, at },
      { type: "agent", at, diffs: [], media: [], text: "The median lookup took **54 ms less** with the cache in this example." },
    ],
  };
}
