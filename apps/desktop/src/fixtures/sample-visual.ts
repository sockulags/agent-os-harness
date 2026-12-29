import defaults from "../../../../crates/core/src/render.css?raw";
import bridge from "../../src-tauri/src/render-bridge.js?raw";
import snapshot from "../../src-tauri/src/render-snapshot.js?raw";
import view from "../../src-tauri/src/render-view.js?raw";
import type { MediaFile } from "../contracts/MediaFile";
import type { ThreadItem } from "../contracts/ThreadItem";
import type { ThreadView } from "../contracts/ThreadView";
import { SAMPLE_THREAD } from "./sample-thread";

const bars = [["Before", 86], ["After", 32]] as const;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><script>${view}\n${snapshot}\n${bridge}</script>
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

const ORDER_FLOW = {
 "title": "How an order moves from cart to delivery",
 "groups": [
  {
   "id": "shop",
   "label": "1. Shop",
   "note": "In the browser"
  },
  {
   "id": "pay",
   "label": "2. Pay",
   "note": "Synchronous"
  },
  {
   "id": "ship",
   "label": "3. Ship",
   "note": "Background jobs"
  }
 ],
 "nodes": [
  {
   "id": "cart",
   "group": "shop",
   "label": "Cart",
   "note": "Items and quantities"
  },
  {
   "id": "checkout",
   "group": "shop",
   "label": "Checkout",
   "note": "Address and delivery option"
  },
  {
   "id": "review",
   "group": "shop",
   "label": "Review",
   "note": "Totals with tax"
  },
  {
   "id": "charge",
   "group": "pay",
   "label": "Charge card",
   "note": "Payment provider, 3-D Secure"
  },
  {
   "id": "orders",
   "group": "pay",
   "label": "Save order",
   "note": "orders table, status paid",
   "kind": "store",
   "accent": true
  },
  {
   "id": "receipt",
   "group": "pay",
   "label": "Receipt",
   "note": "Email via outbox",
   "kind": "external"
  },
  {
   "id": "pick",
   "group": "ship",
   "label": "Pick and pack",
   "note": "Warehouse queue"
  },
  {
   "id": "label",
   "group": "ship",
   "label": "Shipping label",
   "note": "Carrier API"
  },
  {
   "id": "track",
   "group": "ship",
   "label": "Tracking",
   "note": "Updates the customer"
  }
 ],
 "edges": [
  "cart -> checkout",
  "checkout -> review",
  "review -> charge: Place order",
  "charge -> orders",
  "orders -> receipt",
  "orders -> pick: paid orders only",
  "pick -> label",
  "label -> track",
  "track --> receipt: delivered"
 ]
};

/** Spec 101: the parts an agent can use in a reply, each on its own. */
const part = (name: string, content: object) => "```" + name + "\n" + JSON.stringify(content) + "\n```";
const picture = (name: string): MediaFile => ({ path: `C:\\shots\\${name}`, kind: "image", bytes: 120_000, shape: [1280, 800] });
export const PART_ITEMS: ThreadItem[] = [
  { type: "agent", at: SAMPLE_THREAD.meta.createdAt, diffs: [], media: [{ folder: null, files: [picture("skisser-a-adress-dator.png"), picture("skisser-b-adress-dator.png")], total: 2 }], text: "The address step is done.\n\n" + part("difference", {
    title: "Saved addresses come first, so most customers type nothing", before: { label: "Before", image: "shots/skisser-a-adress-dator.png" }, after: { label: "Now", image: "shots/skisser-b-adress-dator.png" },
  }) },
  { type: "agent", at: SAMPLE_THREAD.meta.createdAt, diffs: [], media: [], text: part("difference", {
    title: "The phone fetches 40 threads instead of 2,000", unit: "threads", before: { amount: 2000 }, after: { label: "Now", amount: 40 }, say: "The rest come when you scroll to them.",
  }) },
  { type: "agent", at: SAMPLE_THREAD.meta.createdAt, diffs: [], media: [], text: part("steps", {
    title: "A message is safe before the agent sees it",
    steps: [
      { icon: "phone", title: "You press Send", text: "The message shows at once, with a clock until the computer has it." },
      { icon: "computer", title: "Your computer saves it", text: "It is on disk before anything else happens, so a crash loses nothing." },
      { icon: "agent", title: "The agent reads it", text: "If it is busy, the message waits in line." },
      { icon: "check", title: "You see the answer", text: "The clock is gone and the words arrive as they are written." },
    ],
  }) },
  { type: "agent", at: SAMPLE_THREAD.meta.createdAt, diffs: [], media: [], text: part("choice", {
    title: "Mica moves smoothly, Acrylic shows more of the desktop",
    options: [
      { name: "Mica", recommended: true, facts: { "Moving the window": "Follows your hand", "What shows through": "A tint of the wallpaper" } },
      { name: "Acrylic", facts: { "Moving the window": "Lags behind", "What shows through": "Everything behind it, blurred" } },
    ],
    say: "You can change it later in Settings.",
  }) },
];

export function visualThread(id = "lookup"): ThreadView {
  const at = SAMPLE_THREAD.meta.createdAt;
  return {
    ...SAMPLE_THREAD,
    turnRunning: false, now: null, turnStartedAt: null, workers: [], subagents: [], plan: [],
    run: { ...SAMPLE_THREAD.run, run: "lookup", phase: "ended", stage: "investigation", stages: ["investigation"], journey: "something-new", acceptance: "Explain the change in median latency" },
    meta: { ...SAMPLE_THREAD.meta, id, title: "Where does the lookup spend its time?" },
    items: id === "parts" ? [{ type: "user", at, text: "What changed?", steered: false, attachments: [] }, ...PART_ITEMS] : [
      { type: "user", at, text: "Show me how caching affects lookup time.", steered: false, attachments: [] },
      { type: "agent", at, diffs: [], media: [], text: "### How requests flow\n\n```mermaid\nflowchart LR\nA[Request] --> B{Cached?}\nB -->|Yes| C[Response]\nB -->|No| D[Lookup] --> C\n```" },
      { type: "agent", at, diffs: [], media: [], text: '### Cache coverage\n\n```svg\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 54"><title>Eight in ten lookups hit the cache</title><rect x="0" y="4" width="640" height="9" rx="5" fill="var(--border)"/><rect x="0" y="4" width="512" height="9" rx="5" fill="var(--chart-1)"/><text x="0" y="40" font-family="system-ui, sans-serif" font-size="14" fill="currentColor">80% served from cache</text></svg>\n```' },
      { type: "agent", at, diffs: [], media: [], text: "### Order flow\n\n```diagram\n" + JSON.stringify(ORDER_FLOW, null, 1) + "\n```" },
      { type: "render", id: "comparison", title: "Lookup time", height: 150, at },
      { type: "agent", at, diffs: [], media: [], text: "The median lookup took **54 ms less** with the cache in this example." },
    ],
  };
}
