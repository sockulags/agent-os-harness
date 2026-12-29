import { boxOf, insetsIn, rectOf } from "./boxes";
import { colorOf, faded, fadedFill, lineOf } from "./css";
import { fillsOf } from "./boxes";
import { bulletOf, childrenOf, inLine, holdsSpecial, listOf, plain, under } from "./flow";
import type { Fonts } from "./fonts";
import { placed, type Body, type Cell, type Fill, type Item, type Line, type Rect } from "./model";
import { frameOf, rowsOf, styleOf, isElement, type Block, type Texts } from "./text";

function blocksIn(cell: HTMLElement, fonts: Fonts): Block[] | null {
  const content = childrenOf(cell);
  const block = (node: Element, nodes: Node[]): Block => ({ node, rows: rowsOf(nodes), ...bulletOf(node, fonts), level: 0, step: null });
  if (content.every((node) => inLine(node) && !holdsSpecial(node))) return [block(cell, content)].filter(({ rows }) => rows.length);
  const blocks: Block[] = [];
  for (const node of content) {
    if (node.nodeType === 3 && !node.nodeValue!.trim()) continue;
    if (!isElement(node)) return null;
    const list = /^(UL|OL)$/.test(node.tagName) ? listOf(node, fonts) : plain(node) ? [block(node, [node])] : null;
    if (!list) return null;
    blocks.push(...list);
  }
  return under(blocks) ? blocks : null;
}

/** A table that PowerPoint can hold as one, or null when a cell has more than text in it. */
export async function tableOf(table: HTMLTableElement, texts: Texts, fonts: Fonts, opacity: number): Promise<Item[] | null> {
  const own = styleOf(table);
  if (table.querySelector("table, [data-step], [data-morph]")) return null;
  const rows = [...table.rows].filter((row) => styleOf(row).display === "table-row").sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  const collapse = own.borderCollapse === "collapse";
  const cells = rows.flatMap((row) => [...row.cells]);
  if (!cells.length) return null;
  const shows = (cell: Element) => colorOf(styleOf(cell).backgroundColor).a > 0 || (["top", "right", "bottom", "left"] as const).some((side) => lineOf(styleOf(cell), side));
  if (!collapse && parseFloat(own.borderSpacing) > 0.5 && cells.some(shows)) return null;

  const grid: ({ cell: HTMLTableCellElement; row: number; column: number } | undefined)[][] = rows.map(() => []);
  rows.forEach((row, at) => {
    let column = 0;
    for (const cell of row.cells) {
      while (grid[at]![column]) column++;
      for (let down = 0; down < cell.rowSpan && grid[at + down]; down++) for (let across = 0; across < cell.colSpan; across++) grid[at + down]![column + across] = { cell, row: at, column };
      column += cell.colSpan;
    }
  });
  const width = Math.max(...grid.map((row) => row.length));
  const area = rectOf(rows[0]!);
  const last = rectOf(rows.at(-1)!);
  const starts = Array.from({ length: width }, (_, column) => {
    const lefts = grid.flatMap((row, at) => row[column]?.column === column && row[column]!.row === at ? [rectOf(row[column]!.cell).x] : []);
    return lefts.length ? Math.min(...lefts) : null;
  });
  if (starts.some((start) => start === null)) return null;
  const edges = [...starts as number[], area.x + area.w];
  // Columns from right to left would come out in the wrong order.
  if (edges.some((edge, index) => index > 0 && edge < edges[index - 1]!)) return null;
  const tops = [...rows.map((row) => rectOf(row).y), last.y + last.h];

  const lines = new Map<string, Line>();
  const offer = (key: string, line: Line | null) => {
    if (line && line.width > (lines.get(key)?.width ?? 0)) lines.set(key, { ...line, color: faded(line.color, opacity) });
  };
  const outline = (node: Element, [top, right, bottom, left]: [number, number, number, number]) => {
    const style = styleOf(node);
    for (let column = left; column < right; column++) { offer(`h${top}/${column}`, lineOf(style, "top")); offer(`h${bottom}/${column}`, lineOf(style, "bottom")); }
    for (let row = top; row < bottom; row++) { offer(`v${row}/${left}`, lineOf(style, "left")); offer(`v${row}/${right}`, lineOf(style, "right")); }
  };
  const built: Cell[][] = [];
  for (const [at, row] of grid.entries()) {
    if (collapse) outline(rows[at]!, [at, width, at + 1, 0]);
    const made: Cell[] = [];
    for (let column = 0; column < width; column++) {
      const known = row[column];
      const empty: Body = { paragraphs: [], insets: [0, 0, 0, 0], wrap: true, needs: null, anchor: "t" };
      const cell: Cell = { body: empty, fill: null, lines: { left: null, top: null, right: null, bottom: null }, across: 1, down: 1, covered: "" };
      made.push(cell);
      if (!known) continue;
      if (known.row !== at || known.column !== column) { cell.covered = known.column !== column ? "across" : "down"; continue; }
      const node = known.cell;
      const style = styleOf(node);
      [cell.across, cell.down] = [Math.min(node.colSpan, width - column), Math.min(node.rowSpan, rows.length - at)];
      outline(node, [at, column + cell.across, at + cell.down, column]);
      let fill: Fill | undefined;
      for (const from of [node, rows[at]!, rows[at]!.parentElement!]) {
        if (from === table) break;
        const fills = fillsOf(styleOf(from), rectOf(from));
        if (!fills) return null;
        fill ??= fills.at(-1);
      }
      cell.fill = fill ? fadedFill(fill, opacity) : null;
      const blocks = blocksIn(node, fonts);
      if (!blocks) return null;
      if (!blocks.length) continue;
      const rect: Rect = { x: edges[column]!, y: tops[at]!, w: edges[column + cell.across]! - edges[column]!, h: tops[at + cell.down]! - tops[at]! };
      const frame = frameOf(blocks, texts, fonts, { ...rectOf(node), w: rectOf(node).w - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) });
      const insets = insetsIn(rect, frame) ?? [Math.max(0, frame.x - rect.x), frame.y - rect.y, 0, 0];
      const anchor = style.verticalAlign === "middle" ? "ctr" : style.verticalAlign === "bottom" ? "b" : "t";
      cell.body = { ...frame.body!, wrap: true, anchor, insets: [insets[0], anchor === "t" ? Math.max(0, insets[1]) : 0, insets[2], anchor === "b" ? Math.max(0, rect.y + rect.h - frame.y - frame.h) : 0] };
    }
    built.push(made);
  }
  const outer = collapse ? [] : await boxOf(table, rectOf(table), opacity, null);
  if (collapse) outline(table, [0, width, rows.length, 0]);
  built.forEach((row, at) => row.forEach((cell, column) => {
    cell.lines = {
      left: lines.get(`v${at}/${column}`) ?? null, right: lines.get(`v${at}/${column + cell.across}`) ?? null,
      top: lines.get(`h${at}/${column}`) ?? null, bottom: lines.get(`h${at + cell.down}/${column}`) ?? null,
    };
  }));
  const whole = { x: area.x, y: area.y, w: area.w, h: last.y + last.h - area.y };
  return [...outer, {
    ...placed(whole, "Table"), kind: "table", columns: edges.slice(1).map((edge, index) => edge - edges[index]!),
    rows: built.map((row, index) => ({ height: tops[index + 1]! - tops[index]!, cells: row })),
  }];
}
