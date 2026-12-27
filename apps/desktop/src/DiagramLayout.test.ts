import { describe, expect, it } from "vitest";

import { layoutDiagram, type Layout, type Measure } from "./components/diagram-layout";
import { parseDiagram } from "./components/diagram-spec";
import { diagramSvg } from "./components/diagram-svg";

const measure: Measure = (text, style) => text.length * (style === "label" ? 7.8 : 7);

const flow = {
  title: "Order flow",
  groups: [{ id: "shop", label: "1. Shop", note: "In the browser" }, { id: "pay", label: "2. Pay" }, { id: "ship", label: "3. Ship" }],
  nodes: [
    { id: "cart", group: "shop", label: "Cart", note: "Items and quantities" },
    { id: "checkout", group: "shop", label: "Checkout", note: "Address and delivery option" },
    { id: "review", group: "shop", label: "Review", note: "Totals with tax" },
    { id: "coupon", group: "shop", label: "Coupon", note: "Optional discount code" },
    { id: "charge", group: "pay", label: "Charge card" },
    { id: "orders", group: "pay", label: "Save order", kind: "store", accent: true },
    { id: "receipt", group: "pay", label: "Receipt", kind: "external" },
    { id: "pick", group: "ship", label: "Pick and pack" },
    { id: "label", group: "ship", label: "Shipping label" },
    { id: "track", group: "ship", label: "Tracking" },
  ],
  edges: [
    "cart -> checkout", "checkout -> review", "review -> coupon", "review -> charge: Place order", "charge -> orders",
    "orders -> receipt", "orders -> pick: paid orders only", "pick -> label", "label -> track", "track --> receipt: delivered",
    "cart -> track: skips ahead",
  ],
};

type Box = { x: number; y: number; w: number; h: number };
const inside = (point: { x: number; y: number }, box: Box) => point.x > box.x + 0.5 && point.x < box.x + box.w - 0.5 && point.y > box.y + 0.5 && point.y < box.y + box.h - 0.5;
const onBorder = (point: { x: number; y: number }, box: Box) =>
  point.x >= box.x - 0.5 && point.x <= box.x + box.w + 0.5 && point.y >= box.y - 0.5 && point.y <= box.y + box.h + 0.5 && !inside(point, box);

function check(layout: Layout, width: number) {
  const nodes = new Map(layout.nodes.map((node) => [node.id, node]));
  for (const node of layout.nodes) {
    expect(node.x).toBeGreaterThanOrEqual(0);
    expect(node.x + node.w).toBeLessThanOrEqual(width);
    for (const other of layout.nodes) {
      if (other === node) continue;
      const apart = node.x + node.w <= other.x || other.x + other.w <= node.x || node.y + node.h <= other.y || other.y + other.h <= node.y;
      expect(apart, `${node.id} overlaps ${other.id}`).toBe(true);
    }
  }
  expect(layout.x + layout.width).toBeLessThanOrEqual(width + 1);
  flow.edges.forEach((text, at) => {
    const [from, to] = text.split(/\s*--?>\s*|:/).map((part) => part.trim());
    const edge = layout.edges[at]!;
    expect(onBorder(edge.points[0]!, nodes.get(from!)!), `${text} starts on its box`).toBe(true);
    expect(onBorder(edge.points.at(-1)!, nodes.get(to!)!), `${text} ends on its box`).toBe(true);
    for (let i = 1; i < edge.points.length; i++) {
      const a = edge.points[i - 1]!;
      const b = edge.points[i]!;
      expect(a.x === b.x || a.y === b.y, `${text} runs on right angles`).toBe(true);
      // No arrow runs through a box it does not start or end at.
      for (const node of layout.nodes) {
        if (node.id === from || node.id === to) continue;
        const crosses = Math.max(a.x, b.x) > node.x + 0.5 && Math.min(a.x, b.x) < node.x + node.w - 0.5
          && Math.max(a.y, b.y) > node.y + 0.5 && Math.min(a.y, b.y) < node.y + node.h - 0.5;
        expect(crosses, `${text} crosses ${node.id}`).toBe(false);
      }
    }
  });
}

describe("diagram blocks", () => {
  it("lays groups out as bands that fit the thread's width at any size", () => {
    const spec = parseDiagram(JSON.stringify(flow));
    const wide = layoutDiagram(spec, 1100, measure);
    const narrow = layoutDiagram(spec, 480, measure);
    check(wide, 1100);
    check(narrow, 480);
    expect(wide.bands.filter((band) => band.framed)).toHaveLength(3);
    expect(wide.bands.every((band) => band.side)).toBe(true);
    expect(narrow.bands.some((band) => band.side)).toBe(false);
    // Narrow wraps the steps into more rows instead of shrinking the text.
    const rows = (layout: Layout) => new Set(layout.nodes.map((node) => node.y)).size;
    expect(rows(narrow)).toBeGreaterThan(rows(wide));
    expect(narrow.height).toBeGreaterThan(wide.height);
  });

  it("draws one flow without groups in balanced rows, with labels clear of each other", () => {
    const spec = parseDiagram(JSON.stringify({ ...flow, groups: [], nodes: flow.nodes.map(({ group: _group, ...node }) => node) }));
    const layout = layoutDiagram(spec, 760, measure);
    check(layout, 760);
    const labels = layout.edges.flatMap((edge) => (edge.label ? [edge.label] : []));
    for (const a of labels) for (const b of labels) {
      if (a === b) continue;
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + 16 <= b.y || b.y + 16 <= a.y;
      expect(apart, `${a.lines.join(" ")} / ${b.lines.join(" ")}`).toBe(true);
    }
  });

  it("keeps the narrow group heading clear of an incoming arrow", () => {
    const spec = parseDiagram(JSON.stringify({
      groups: [{ id: "pay" }, { id: "ship", note: "Background jobs" }],
      nodes: [{ id: "charge", group: "pay" }, ...["pick", "label", "track"].map(id => ({ id, group: "ship" }))],
      edges: ["charge -> pick", "pick -> label", "label -> track"],
    }));
    const layout = layoutDiagram(spec, 528, measure);
    const heading = layout.bands[1]!;
    const incoming = layout.edges[0]!.points.at(-1)!;
    expect(heading.side).toBe(false);
    expect(heading.labelX).toBeGreaterThan(incoming.x);
    expect(heading.labelX + measure(heading.note[0]!, "bandNote")).toBeLessThan(heading.w);
  });

  it.each([320, 480, 1100])("keeps a labelled retry outside its own box at %i px", (width) => {
    const spec = parseDiagram(JSON.stringify({
      nodes: [{ id: "check" }, { id: "review" }],
      edges: ["check -> check: retry", "review --> review: repeat"],
    }));
    const layout = layoutDiagram(spec, width, measure);
    expect(layout.edges).toHaveLength(2);
    expect(layout.width).toBeLessThanOrEqual(width);
    for (const [i, edge] of layout.edges.entries()) {
      const node = layout.nodes[i]!;
      expect(edge.dashed).toBe(i === 1);
      expect(edge.label?.lines).toEqual([i === 0 ? "retry" : "repeat"]);
      expect(edge.points.length).toBeGreaterThanOrEqual(4);
      expect(onBorder(edge.points[0]!, node)).toBe(true);
      expect(onBorder(edge.points.at(-1)!, node)).toBe(true);
      expect(edge.points.at(-1)).not.toEqual(edge.points[0]);
      edge.points.slice(1).forEach((b, at) => {
        const a = edge.points[at]!;
        expect(a.x === b.x || a.y === b.y).toBe(true);
        for (const box of layout.nodes) {
          expect(inside({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, box)).toBe(false);
        }
      });
    }
  });

  it("explains what is wrong with a block", () => {
    expect(() => parseDiagram("{nodes: []}")).toThrow(/holds JSON/);
    expect(() => parseDiagram('{"nodes": []}')).toThrow(/at least one node/);
    expect(() => parseDiagram('{"nodes": [{"id": "a"}], "edges": ["a -> b"]}')).toThrow(/"b", which is not a node id/);
    expect(() => parseDiagram('{"nodes": [{"id": "a", "group": "x"}]}')).toThrow(/group "x"/);
    expect(() => parseDiagram('{"nodes": [{"id": "a", "kind": "cloud"}]}')).toThrow(/kind "cloud"/);
    expect(parseDiagram('{"nodes": [{"id": "a"}, {"id": "b"}], "edges": ["a --> b: later", {"from": "b", "to": "a"}]}').edges)
      .toEqual([{ from: "a", to: "b", label: "later", dashed: true }, { from: "b", to: "a", label: undefined, dashed: false }]);
  });

  it("escapes text and draws with the app's colour tokens", () => {
    const spec = parseDiagram('{"title": "A <b> & C", "nodes": [{"id": "a", "label": "<script>", "accent": true}]}');
    const svg = diagramSvg(layoutDiagram(spec, 600, measure), { title: spec.title });
    expect(svg).toContain("<title>A &lt;b&gt; &amp; C</title>");
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("var(--primary)");
    expect(new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("parsererror")).toBeNull();
  });
});
