import type { DiagramSpec, NodeKind, SpecGroup, SpecNode } from "./diagram-spec";

// Groups become bands stacked top to bottom; inside a band the steps run left to right and wrap
// into balanced rows. Every arrow runs on right angles through the gaps between rows and boxes,
// so no line crosses a box and the text keeps one size whatever the thread's width.

export type Style = "label" | "note" | "edge" | "band" | "bandNote";
export type Measure = (text: string, style: Style) => number;

export const TYPE: Record<Style, { size: number; weight: number; line: number }> = {
  label: { size: 14, weight: 600, line: 19 },
  note: { size: 12.5, weight: 400, line: 17 },
  edge: { size: 12, weight: 500, line: 16 },
  band: { size: 13, weight: 650, line: 18 },
  bandNote: { size: 12, weight: 400, line: 16 },
};

const PAD_X = 14;
const PAD_Y = 11;
const MIN_NODE = 136;
const MAX_NODE = 300;
const COL_GAP = 36;
const ROW_GAP = 40;
const STACK_GAP = 14;
const BAND_PAD = 16;
const BAND_GAP = 46;
const SIDE_LABEL = 148;
const LANE = 6;

export type Point = { x: number; y: number };
export type LaidNode = { id: string; x: number; y: number; w: number; h: number; label: string[]; note: string[]; kind: NodeKind; accent: boolean; top: boolean; bottom: boolean; gutter: number };
export type LaidBand = { x: number; y: number; w: number; h: number; framed: boolean; side: boolean; labelX: number; label: string[]; note: string[] };
export type LaidEdge = { points: Point[]; dashed: boolean; accent: boolean; label?: { x: number; y: number; lines: string[]; w: number } };
export type Layout = { width: number; height: number; x: number; y: number; bands: LaidBand[]; nodes: LaidNode[]; edges: LaidEdge[] };

export function wrap(text: string, max: number, style: Style, measure: Measure): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? line + " " + word : word;
    if (measure(next, style) <= max || !line) {
      line = next;
    } else {
      lines.push(line);
      line = word;
    }
    // A single word longer than the box is cut where it overflows.
    while (measure(line, style) > max && line.length > 1) {
      let cut = line.length - 1;
      while (cut > 1 && measure(line.slice(0, cut), style) > max) cut--;
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
    }
  }
  if (line) lines.push(line);
  return lines;
}

type Band = { group?: SpecGroup; nodes: SpecNode[] };

function bandsOf(spec: DiagramSpec): Band[] {
  const groups = new Map(spec.groups.map((group) => [group.id, group]));
  const bands: Band[] = [];
  const seen = new Map<string, Band>();
  for (const node of spec.nodes) {
    if (node.group) {
      let band = seen.get(node.group);
      if (!band) {
        band = { group: groups.get(node.group), nodes: [] };
        seen.set(node.group, band);
        bands.push(band);
      }
      band.nodes.push(node);
    } else {
      const last = bands.at(-1);
      if (last && !last.group) last.nodes.push(node);
      else bands.push({ nodes: [node] });
    }
  }
  return bands;
}

// Longest path from the band's sources, ignoring arrows that close a cycle.
function columns(nodes: SpecNode[], spec: DiagramSpec): SpecNode[][] {
  const inside = new Set(nodes.map((node) => node.id));
  const order = new Map(nodes.map((node, at) => [node.id, at]));
  const out = new Map<string, string[]>(nodes.map((node) => [node.id, []]));
  for (const edge of spec.edges) if (inside.has(edge.from) && inside.has(edge.to)) out.get(edge.from)!.push(edge.to);
  const state = new Map<string, number>();
  const forward = new Map<string, string[]>(nodes.map((node) => [node.id, []]));
  const visit = (id: string) => {
    state.set(id, 1);
    for (const next of out.get(id)!) {
      if (state.get(next) === 1) continue;
      forward.get(id)!.push(next);
      if (!state.has(next)) visit(next);
    }
    state.set(id, 2);
  };
  for (const node of nodes) if (!state.has(node.id)) visit(node.id);
  const rank = new Map<string, number>(nodes.map((node) => [node.id, 0]));
  // Declaration order is a valid order after back edges are dropped often enough; iterate to a fixpoint.
  for (let changed = true, rounds = 0; changed && rounds < nodes.length + 1; rounds++) {
    changed = false;
    for (const node of nodes) {
      for (const next of forward.get(node.id)!) {
        if (rank.get(next)! < rank.get(node.id)! + 1) {
          rank.set(next, rank.get(node.id)! + 1);
          changed = true;
        }
      }
    }
  }
  const byRank = new Map<number, SpecNode[]>();
  for (const node of nodes) byRank.set(rank.get(node.id)!, [...(byRank.get(rank.get(node.id)!) ?? []), node]);
  return [...byRank.keys()].sort((a, b) => a - b).map((key) => byRank.get(key)!.sort((a, b) => order.get(a.id)! - order.get(b.id)!));
}

type Row = { top: number; bottom: number; gapAbove: number; gapBelow: number; band: number };

export function layoutDiagram(spec: DiagramSpec, target: number, measure: Measure): Layout {
  // Lay out once, see how many arrows and labels each gap carries, and widen the busy gaps.
  const first = place2(spec, target, measure, new Map());
  return first.extra.size ? place2(spec, target, measure, first.extra).layout : first.layout;
}

function place2(spec: DiagramSpec, target: number, measure: Measure, extra: Map<number, number>): { layout: Layout; extra: Map<number, number> } {
  // One pixel each side keeps the band strokes inside the drawing.
  const width = Math.max(320, Math.round(target)) - 2;
  const bands = bandsOf(spec);
  const framed = spec.groups.length > 0;
  const side = framed && width >= 640;
  const nodeBand = new Map<string, number>();
  bands.forEach((band, at) => band.nodes.forEach((node) => nodeBand.set(node.id, at)));
  const laidBands: LaidBand[] = [];
  const nodes = new Map<string, LaidNode>();
  const rowOf = new Map<string, number>();
  const rows: Row[] = [];
  let y = 0;
  let nodesLeft = Infinity;
  let nodesRight = 0;

  bands.forEach((band, bandAt) => {
    const isFramed = framed && !!band.group;
    const pad = framed ? BAND_PAD : 20;
    const labelWidth = side ? SIDE_LABEL - 20 : width - 2 * pad;
    const label = band.group ? wrap(band.group.label, labelWidth, "band", measure) : [];
    const note = band.group?.note ? wrap(band.group.note, labelWidth, "bandNote", measure) : [];
    const labelHeight = label.length * TYPE.band.line + (note.length ? 4 + note.length * TYPE.bandNote.line : 0);
    const left = pad + (side && band.group ? SIDE_LABEL : 0);
    const available = width - left - pad;
    const intraLabels = spec.edges.filter((edge) => edge.label && nodeBand.get(edge.from) === bandAt && nodeBand.get(edge.to) === bandAt);
    const colGap = Math.min(132, Math.max(COL_GAP, ...intraLabels.map((edge) => Math.min(112, measure(edge.label!, "edge")) + 20)));
    const cols = columns(band.nodes, spec);
    const fit = Math.max(1, Math.floor((available + colGap) / (MIN_NODE + colGap)));
    const rowCount = Math.ceil(cols.length / fit);
    const perRow = Math.ceil(cols.length / rowCount);
    const colWidth = Math.min(MAX_NODE, Math.floor((available - (perRow - 1) * colGap) / perRow));
    const top = y;
    let cursor = top + pad + (band.group && !side ? labelHeight + 10 : 0);
    for (let r = 0; r < rowCount; r++) {
      const slice = cols.slice(r * perRow, (r + 1) * perRow);
      const sized = slice.map((column) => column.map((node) => {
        const text = colWidth - 2 * PAD_X;
        const lines = wrap(node.label, text, "label", measure);
        const notes = node.note ? wrap(node.note, text, "note", measure) : [];
        const h = 2 * PAD_Y + lines.length * TYPE.label.line + (notes.length ? 3 + notes.length * TYPE.note.line : 0);
        return { node, lines, notes, h };
      }));
      const heights = sized.map((column) => column.reduce((sum, item) => sum + item.h, 0) + (column.length - 1) * STACK_GAP);
      const rowHeight = Math.max(...heights);
      const rowIndex = rows.length;
      sized.forEach((column, c) => {
        const x = left + c * (colWidth + colGap);
        // A lone card in its column takes the row's height, so cards in a row line up.
        const stretch = column.length === 1 && (column[0]!.node.kind === "step" || column[0]!.node.kind === "external");
        let at = stretch ? cursor : cursor + (rowHeight - heights[c]!) / 2;
        column.forEach((item, index) => {
          const h = stretch ? rowHeight : item.h;
          nodes.set(item.node.id, {
            id: item.node.id, x, y: at, w: colWidth, h, label: item.lines, note: item.notes, kind: item.node.kind, accent: item.node.accent,
            top: index === 0, bottom: index === column.length - 1, gutter: colGap / 2,
          });
          rowOf.set(item.node.id, rowIndex);
          at += h + STACK_GAP;
        });
        nodesLeft = Math.min(nodesLeft, x);
        nodesRight = Math.max(nodesRight, x + colWidth);
      });
      rows.push({ top: cursor, bottom: cursor + rowHeight, gapAbove: 0, gapBelow: 0, band: bandAt });
      cursor += rowHeight + ROW_GAP + (extra.get(rows.length) ?? 0);
    }
    const contentBottom = cursor - ROW_GAP;
    const bottom = Math.max(contentBottom + pad, side && band.group ? top + 2 * pad + labelHeight : 0);
    laidBands.push({ x: 0, y: top, w: width, h: bottom - top, framed: isFramed, side: side && !!band.group, labelX: BAND_PAD, label, note });
    y = bottom + (framed ? BAND_GAP : ROW_GAP) + (extra.get(rows.length) ?? 0);
  });

  // The line each arrow runs along between two rows: the middle of the gap.
  rows.forEach((row, at) => {
    const prev = rows[at - 1];
    const next = rows[at + 1];
    const edgeAbove = prev ? (prev.band === row.band ? prev.bottom : laidBands[prev.band]!.y + laidBands[prev.band]!.h) : 0;
    const edgeBelow = next ? (next.band === row.band ? next.top : laidBands[next.band]!.y) : 0;
    const ownTop = prev && prev.band !== row.band ? laidBands[row.band]!.y : row.top;
    const ownBottom = next && next.band !== row.band ? laidBands[row.band]!.y + laidBands[row.band]!.h : row.bottom;
    const band = laidBands[row.band]!;
    row.gapAbove = prev ? (edgeAbove + ownTop) / 2 : framed ? band.y - BAND_GAP / 2 : row.top - 16;
    row.gapBelow = next ? (ownBottom + edgeBelow) / 2 : framed ? band.y + band.h + BAND_GAP / 2 : row.bottom + 16;
  });

  const { edges, demand } = route(spec, nodes, rowOf, rows, nodesLeft - (framed ? 12 : 14), nodesRight + (framed ? 10 : 14), measure);
  for (const band of laidBands) {
    if (!band.side && band.label.length) band.labelX = headingPosition(band, edges, measure);
  }
  const all = [
    ...laidBands.map((band) => [band.x, band.y, band.x + band.w, band.y + band.h]),
    ...[...nodes.values()].map((node) => [node.x, node.y, node.x + node.w, node.y + node.h]),
    ...edges.flatMap((edge) => [
      ...edge.points.map((point) => [point.x - 6, point.y - 6, point.x + 6, point.y + 6]),
      ...(edge.label ? [[edge.label.x, edge.label.y - 4, edge.label.x + edge.label.w, edge.label.y + edge.label.lines.length * TYPE.edge.line + 4]] : []),
    ]),
  ];
  const minX = Math.min(...all.map((box) => box[0]!)) - 1;
  const minY = Math.min(...all.map((box) => box[1]!)) - 1;
  const maxX = Math.max(...all.map((box) => box[2]!)) + 1;
  const maxY = Math.max(...all.map((box) => box[3]!)) + 1;
  const more = new Map<number, number>();
  for (const [gap, need] of demand) {
    const row = rows[gap];
    const prev = rows[gap - 1];
    if (!row || !prev) continue;
    const room = (row.band === prev.band ? ROW_GAP : framed ? BAND_GAP : ROW_GAP) + (extra.get(gap) ?? 0);
    if (need > room) more.set(gap, need - room + (extra.get(gap) ?? 0));
  }
  return { layout: { x: minX, y: minY, width: maxX - minX, height: maxY - minY, bands: laidBands, nodes: [...nodes.values()], edges }, extra: more };
}

// In a narrow thread the heading moves above the cards. Leave room for arrows
// entering through that strip, including return paths from a later band.
function headingPosition(band: LaidBand, edges: LaidEdge[], measure: Measure) {
  const width = Math.max(...band.label.map(text => measure(text, "band")), ...band.note.map(text => measure(text, "bandNote")));
  const top = band.y + 14;
  const bottom = top + band.label.length * TYPE.band.line + 4 + band.note.length * TYPE.bandNote.line;
  const crossings: number[] = [];
  for (const { points } of edges) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      if (a.x === b.x && Math.min(a.y, b.y) < bottom && Math.max(a.y, b.y) > top) crossings.push(a.x);
    }
  }
  let x = BAND_PAD;
  for (const at of crossings.sort((a, b) => a - b)) {
    if (at >= x + width + 10) break;
    x = Math.max(x, at + 10);
  }
  return x + width <= band.w - BAND_PAD ? x : BAND_PAD;
}

function route(spec: DiagramSpec, nodes: Map<string, LaidNode>, rowOf: Map<string, number>, rows: Row[], leftX: number, rightX: number, measure: Measure) {
  type Plan = { kind: "side" | "over" | "down" | "far" | "back"; from: LaidNode; to: LaidNode; spec: DiagramSpec["edges"][number] };
  const plans: Plan[] = spec.edges.map((edge) => {
    const from = nodes.get(edge.from)!;
    const to = nodes.get(edge.to)!;
    const rf = rowOf.get(edge.from)!;
    const rt = rowOf.get(edge.to)!;
    let kind: Plan["kind"];
    if (rf === rt) {
      const between = [...nodes.values()].some((node) => rowOf.get(node.id) === rf && node.x > from.x && node.x < to.x);
      kind = to.x > from.x && !between ? "side" : "over";
    } else if (rt === rf + 1) kind = "down";
    else kind = rt > rf ? "far" : "back";
    return { kind, from, to, spec: edge };
  });

  // A box under another in its column is left and entered from the side, so no line crosses
  // its neighbour. Several arrows on one side of a box, or on one gap line, are spread apart.
  const exitSide = (plan: Plan) => {
    const up = plan.kind === "over" || plan.kind === "back";
    // A retry must leave and return through different ports, even on a single node.
    if (plan.kind === "side" || plan.from === plan.to) return "right";
    return up ? (plan.from.top ? "top" : "right") : plan.from.bottom ? "bottom" : "right";
  };
  const entrySide = (plan: Plan) => (plan.kind === "side" ? "left" : plan.to.top ? "top" : "left");
  const ports = new Map<string, Plan[]>();
  const addPort = (key: string, plan: Plan) => ports.set(key, [...(ports.get(key) ?? []), plan]);
  const lanes = new Map<string, Plan[]>();
  const addLane = (key: string, plan: Plan) => lanes.set(key, [...(lanes.get(key) ?? []), plan]);
  for (const plan of plans) {
    const rf = rowOf.get(plan.from.id)!;
    const rt = rowOf.get(plan.to.id)!;
    addPort(plan.from.id + ":" + exitSide(plan), plan);
    addPort(plan.to.id + ":" + entrySide(plan), plan);
    if (plan.kind === "over") addLane("gap" + rf, plan);
    if (plan.kind === "down") addLane("gap" + (rf + 1), plan);
    if (plan.kind === "far") {
      addLane("gap" + (rf + 1), plan);
      addLane("gap" + rt, plan);
      addLane("left", plan);
    }
    if (plan.kind === "back") {
      addLane("gap" + rf, plan);
      addLane("gap" + rt, plan);
      addLane("right", plan);
    }
  }
  const offset = (map: Map<string, Plan[]>, key: string, plan: Plan, step: number) => {
    const list = map.get(key) ?? [plan];
    return (list.indexOf(plan) - (list.length - 1) / 2) * step;
  };
  const count = (key: string) => Math.max(1, ports.get(key)?.length ?? 1);

  // Lanes that carry words sit a line apart, so labels do not cover each other's lines.
  const step = (key: string) => (lanes.get(key)?.some((plan) => plan.spec.label) ? 20 : LANE);
  const demand = new Map<number, number>();
  for (const [key, list] of lanes) {
    if (!key.startsWith("gap")) continue;
    const labelled = list.some((plan) => plan.spec.label);
    demand.set(Number(key.slice(3)), 20 + (list.length - 1) * step(key) + (labelled ? 10 : 0));
  }
  const taken: Label[] = [];
  const edges = plans.map((plan): LaidEdge => {
    const { from, to } = plan;
    const rf = rowOf.get(from.id)!;
    const rt = rowOf.get(to.id)!;
    const port = (node: LaidNode, side: string): Point => {
      const key = node.id + ":" + side;
      if (side === "top" || side === "bottom") {
        const x = node.x + node.w / 2 + offset(ports, key, plan, Math.min(22, (node.w - 24) / count(key)));
        return { x, y: side === "top" ? node.y : node.y + node.h };
      }
      const y = node.y + node.h / 2 + offset(ports, key, plan, Math.min(16, (node.h - 12) / count(key)));
      return { x: side === "left" ? node.x : node.x + node.w, y };
    };
    const lane = (key: string, base: number) => base + offset(lanes, key, plan, step(key));
    const out = exitSide(plan);
    const into = entrySide(plan);
    const start = port(from, out);
    const end = port(to, into);
    // Leaving or entering from the side first steps into the column gutter.
    const gutter = from === to ? 10 : from.gutter;
    const exit = out === "right" && plan.kind !== "side" ? [start, { x: from.x + from.w + gutter, y: start.y }] : [start];
    const entry = into === "left" && plan.kind !== "side" ? [{ x: to.x - (from === to ? gutter : to.gutter), y: end.y }, end] : [end];
    const sx = exit.at(-1)!.x;
    const tx = entry[0]!.x;
    let points: Point[];
    if (plan.kind === "side") {
      const mx = (start.x + end.x) / 2;
      points = [start, { x: mx, y: start.y }, { x: mx, y: end.y }, end];
    } else if (plan.kind === "over" || plan.kind === "down") {
      const gy = plan.kind === "over" ? lane("gap" + rf, rows[rf]!.gapAbove) : lane("gap" + (rf + 1), rows[rf]!.gapBelow);
      points = [...exit, { x: sx, y: gy }, { x: tx, y: gy }, ...entry];
    } else if (plan.kind === "far") {
      const g1 = lane("gap" + (rf + 1), rows[rf]!.gapBelow);
      const g2 = lane("gap" + rt, rows[rt]!.gapAbove);
      const lx = lane("left", leftX);
      points = [...exit, { x: sx, y: g1 }, { x: lx, y: g1 }, { x: lx, y: g2 }, { x: tx, y: g2 }, ...entry];
    } else {
      const g1 = lane("gap" + rf, rows[rf]!.gapAbove);
      const g2 = lane("gap" + rt, rows[rt]!.gapAbove);
      const rx = lane("right", rightX);
      points = [...exit, { x: sx, y: g1 }, { x: rx, y: g1 }, { x: rx, y: g2 }, { x: tx, y: g2 }, ...entry];
    }
    points = simplify(points);
    const label = plan.spec.label ? place(plan.spec.label, points, plan.kind, measure, taken) : undefined;
    if (label) taken.push(label);
    return { points, dashed: plan.spec.dashed, accent: from.accent && to.accent, label };
  });
  return { edges, demand };
}

// Drop repeated points and points in the middle of a straight run.
function simplify(points: Point[]) {
  const same = (a: Point, b: Point) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;
  const unique = points.filter((point, at) => at === 0 || !same(point, points[at - 1]!));
  return unique.filter((point, at) => {
    const prev = unique[at - 1];
    const next = unique[at + 1];
    if (!prev || !next) return true;
    return !((Math.abs(prev.x - point.x) < 0.5 && Math.abs(point.x - next.x) < 0.5) || (Math.abs(prev.y - point.y) < 0.5 && Math.abs(point.y - next.y) < 0.5));
  });
}

type Label = NonNullable<LaidEdge["label"]>;
const overlaps = (a: Label, b: Label) =>
  a.x < b.x + b.w + 8 && b.x < a.x + a.w + 8 && a.y < b.y + b.lines.length * TYPE.edge.line + 2 && b.y < a.y + a.lines.length * TYPE.edge.line + 2;

// On a level stretch when the words fit there, otherwise beside the final drop; the first spot
// that does not cover an earlier label wins.
function place(text: string, points: Point[], kind: string, measure: Measure, taken: Label[]): Label {
  const candidates: Label[] = [];
  if (kind === "side") {
    const [a, b] = [points[0]!, points.at(-1)!];
    const room = Math.max(40, Math.abs(b.x - a.x) - 10);
    const lines = wrap(text, room, "edge", measure);
    const w = Math.max(...lines.map((line) => measure(line, "edge")));
    candidates.push({ x: (a.x + b.x) / 2 - w / 2, y: Math.min(a.y, b.y) - 8 - lines.length * TYPE.edge.line, lines, w });
  } else {
    const lines = wrap(text, 280, "edge", measure);
    const w = Math.max(...lines.map((line) => measure(line, "edge")));
    const h = lines.length * TYPE.edge.line;
    const level = points.slice(1)
      .map((point, i) => ({ a: points[i]!, b: point }))
      .filter(({ a, b }) => a.y === b.y && Math.abs(b.x - a.x) >= w + 24)
      .sort((p, q) => Math.abs(q.b.x - q.a.x) - Math.abs(p.b.x - p.a.x));
    for (const { a, b } of level) {
      const lo = Math.min(a.x, b.x) + 12;
      const hi = Math.max(a.x, b.x) - 12 - w;
      for (const t of [0.5, 0.2, 0.8, 0]) candidates.push({ x: lo + (hi - lo) * t, y: a.y - h / 2, lines, w });
    }
    const drop = points.at(-2)!;
    const end = points.at(-1)!;
    candidates.push({ x: drop.x + 8, y: (drop.y + end.y) / 2 - h / 2, lines, w });
    candidates.push({ x: drop.x - 8 - w, y: (drop.y + end.y) / 2 - h / 2, lines, w });
  }
  return candidates.find((label) => !taken.some((other) => overlaps(label, other))) ?? candidates[0]!;
}
