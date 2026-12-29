import { colorIn, css } from "./color";
import { borderCss, fillCss, fillNode, readFill, readLine, type Where } from "./fill";
import { node, px, type Css, type Node } from "./html";
import type { Base } from "./sheet";
import { readBox, readText } from "./text";
import { flag, kid, kids, num, text } from "./xml";

interface Look { fill?: string; color?: string; font?: string; bold?: boolean; borders: Partial<Record<Side, string>> }
type Side = "left" | "right" | "top" | "bottom" | "insideH" | "insideV";
const SIDES: Record<string, "left" | "right" | "top" | "bottom"> = { lnL: "left", lnR: "right", lnT: "top", lnB: "bottom" };

/** The style that Office gives new tables is often not in the file itself. */
const MEDIUM: Record<string, string> = {
  "{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}": "dk1", "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}": "accent1", "{21E4AEA4-8DFA-4A89-87EB-49C32662AFE0}": "accent2", "{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}": "accent3",
  "{00A15C55-8517-42AA-B614-E9B94910E393}": "accent4", "{7DF18680-E054-41AD-8BC1-D1AEF772440D}": "accent5", "{93296810-A885-4BE3-A3E7-6D5BEEA58F35}": "accent6",
};
const GRID = "{5940675A-B579-460E-94D1-54222C63F5DA}";
type Regions = Record<string, Look>;

function builtIn(id: string, where: Where): Regions {
  const scheme = (name: string, tint?: number) => {
    const doc = document.implementation.createDocument(null, "schemeClr");
    const holder = doc.createElement("fill");
    const color = doc.createElement("schemeClr");
    color.setAttribute("val", name);
    if (tint) { const change = doc.createElement("tint"); change.setAttribute("val", String(tint)); color.append(change); }
    holder.append(color);
    const found = colorIn(holder, where);
    return found ? css(found) : "#808080";
  };
  const line = (color: string, width = 1) => `${px(12700 * width * where.scale)} solid ${color}`;
  if (id === GRID) { const one = line(scheme("dk1")); return { wholeTbl: { color: scheme("dk1"), borders: { left: one, right: one, top: one, bottom: one, insideH: one, insideV: one } } }; }
  const accent = MEDIUM[id];
  if (!accent) return {};
  const white = line(scheme("lt1"));
  const strong: Look = { fill: scheme(accent), color: scheme("lt1"), bold: true, borders: {} };
  return {
    wholeTbl: { fill: scheme(accent, 20000), color: scheme("dk1"), borders: { left: white, right: white, top: white, bottom: white, insideH: white, insideV: white } },
    band1H: { fill: scheme(accent, 40000), borders: {} }, band1V: { fill: scheme(accent, 40000), borders: {} },
    firstRow: { ...strong, borders: { bottom: line(scheme("lt1"), 3) } }, lastRow: { ...strong, borders: { top: line(scheme("lt1"), 3) } }, firstCol: strong, lastCol: strong,
  };
}

function readStyle(id: string, where: Where): Regions {
  const styles = kids(where.pack.part("ppt/tableStyles.xml")?.root, "tblStyle");
  const found = styles.find((one) => text(one, "styleId") === id);
  if (!found) return builtIn(id, where);
  return Object.fromEntries(kids(found).map((region): [string, Look] => {
    const cell = kid(region, "tcStyle");
    const words = kid(region, "tcTxStyle");
    const borders: Look["borders"] = {};
    for (const side of kids(kid(cell, "tcBdr"))) {
      // A border that points at the theme does it as a shape does.
      const line = readLine(kid(side, "ln"), side, where);
      borders[side.localName as Side] = line ? borderCss(line) : "0";
    }
    const holder = kid(cell, "fill");
    const color = colorIn(words, where);
    return [region.localName, { fill: fillCss(readFill(fillNode(holder), where), 100, 40) ?? undefined, color: color ? css(color) : undefined, font: kid(words, "fontRef") ? "+mn-lt" : undefined, bold: text(words, "b") === "on" || undefined, borders }];
  }));
}

const MAX_CELLS = 5000;

/** A table, with what most cells share on the table and its rows. */
export function readTable(table: Element, where: Where, base: Base): Node {
  const settings = kid(table, "tblPr");
  const id = kid(settings, "tableStyleId")?.textContent?.trim() ?? "";
  const regions = readStyle(id, where);
  const on = (name: string) => flag(settings, name) === true;
  const widths = kids(kid(table, "tblGrid"), "gridCol").map((column) => (num(column, "w") ?? 0) * where.scale);
  const rows = kids(table, "tr");
  const last = rows.length - 1;
  let count = 0;
  const made: { row: Node; head: boolean }[] = rows.map((row, y) => {
    const cells: Node[] = [];
    kids(row, "tc").forEach((cell, x) => {
      if (flag(cell, "hMerge") || flag(cell, "vMerge") || ++count > MAX_CELLS) return;
      const names = ["wholeTbl"];
      const [headed, firstCol] = [on("firstRow") ? 1 : 0, on("firstCol") ? 1 : 0];
      if (on("bandCol")) names.push((x - firstCol) % 2 ? "band2V" : "band1V");
      if (on("bandRow") && y >= headed) names.push((y - headed) % 2 ? "band2H" : "band1H");
      if (on("firstCol") && x === 0) names.push("firstCol");
      if (on("lastCol") && x === widths.length - 1) names.push("lastCol");
      if (on("lastRow") && y === last && last > 0) names.push("lastRow");
      if (on("firstRow") && y === 0) names.push("firstRow");
      const [across, down] = [Math.min(num(cell, "gridSpan") ?? 1, widths.length - x), Math.min(num(cell, "rowSpan") ?? 1, rows.length - y)];
      cells.push(readCell(cell, names.flatMap((name) => regions[name] ?? []), where, base, { top: y === 0, bottom: y + down > last, left: x === 0, right: x + across >= widths.length }));
      const made = cells.at(-1)!;
      if (across > 1) made.attrs.colspan = String(across);
      if (down > 1) made.attrs.rowspan = String(down);
      if (on("firstRow") && y === 0) made.tag = "th";
    });
    const height = px((num(row, "h") ?? 0) * where.scale);
    return { row: node("tr", { style: { height }, kids: cells }), head: on("firstRow") && y === 0 };
  });
  const result = node("table", { cls: ["table"] });
  for (const { row } of made) share(row, row.kids as Node[], ["background", "color", "font-weight"]);
  const body = made.filter(({ head }) => !head).map(({ row }) => row);
  const all = made.flatMap(({ row }) => row.kids as Node[]);
  share(result, all, ["border", "padding", "font-size", "font-family", "text-align", "vertical-align", "line-height"], true);
  if (body.every((row) => row.style.color === body[0]?.style.color) && body[0]?.style.color) {
    result.style.color = body[0].style.color;
    for (const row of body) delete row.style.color;
  }
  result.kids.push(node("colgroup", { kids: widths.map((width) => node("col", { style: { width: px(width) } })) }));
  const head = made.filter((one) => one.head).map(({ row }) => row);
  if (head.length) result.kids.push(node("thead", { kids: head }));
  result.kids.push(node("tbody", { kids: body }));
  return result;
}

const VARIABLE: Record<string, string> = { border: "--rule", padding: "--room", "vertical-align": "--stand" };
const DEFAULTS: Record<string, string> = { "vertical-align": "top", border: "0" };
/** Moves what the most cells have in common to the element around them. */
function share(parent: Node, cells: Node[], names: string[], most = false) {
  for (const name of names) {
    const counts = new Map<string, number>();
    for (const cell of cells) { const value = cell.style[name]; if (value !== undefined) counts.set(value, (counts.get(value) ?? 0) + 1); }
    const [value, times] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
    if (value === undefined || (most && VARIABLE[name] ? times! < 2 : times !== cells.length)) continue;
    // Cells take no border or padding from a table, so these go by a variable.
    if (most && VARIABLE[name] && cells.some((cell) => cell.style[name] === undefined && !cell.style[`${name}-left`])) continue;
    if (value === DEFAULTS[name]) { for (const cell of cells) if (cell.style[name] === value) delete cell.style[name]; continue; }
    if (name === "border") for (const cell of cells) for (const side of Object.values(SIDES)) if (cell.style[`border-${side}`] === value) delete cell.style[`border-${side}`];
    parent.style[most ? VARIABLE[name] ?? name : name] = value;
    for (const cell of cells) if (cell.style[name] === value) delete cell.style[name];
  }
}

function readCell(cell: Element, looks: Look[], where: Where, base: Base, edge: Record<"top" | "bottom" | "left" | "right", boolean>): Node {
  const own = kid(cell, "tcPr");
  const look = (name: "fill" | "color" | "font") => looks.map((one) => one[name]).filter(Boolean).at(-1);
  const color = look("color");
  const bold = looks.some((one) => one.bold);
  const style = Array.from({ length: 9 }, () => ({ ...color ? { color } : {}, font: look("font") ?? "+mn-lt", ...bold ? { bold } : {} }));
  const inset = (name: string, or: number) => (num(own, name) ?? or) * where.scale;
  const [l, t, r, b] = [inset("marL", 91440), inset("marT", 45720), inset("marR", 91440), inset("marB", 45720)];
  const body = kid(cell, "txBody");
  const box = readBox([null], where);
  const words = readText(body, where, { base, body: { ...box, css: {} }, style });
  const css: Css = { padding: l === r && t === b ? `${px(t)} ${px(l)}` : `${px(t)} ${px(r)} ${px(b)} ${px(l)}`, "vertical-align": { ctr: "middle", b: "bottom" }[text(own, "anchor") ?? "t"] ?? "top" };
  const fill = fillNode(own);
  const paint = fill ? fillCss(readFill(fill, where), 100, 40) : look("fill");
  if (paint) css.background = paint;
  const sides: Record<string, string> = {};
  for (const [name, side] of Object.entries(SIDES)) {
    const inside = side === "left" || side === "right" ? "insideV" : "insideH";
    const found = looks.map(({ borders }) => borders[edge[side] ? side : inside] ?? borders[side]).filter(Boolean).at(-1);
    const line = kid(own, name);
    const drawn = line && (fillNode(line) || num(line, "w")) ? readLine(line, null, where) : undefined;
    sides[side] = drawn === undefined ? found ?? "0" : drawn ? borderCss(drawn) : "0";
  }
  const values = [...new Set(Object.values(sides))];
  if (values.length === 1) css.border = values[0]!;
  else for (const [side, value] of Object.entries(sides)) css[`border-${side}`] = value;
  if (/^vert/.test(text(own, "vert") ?? "")) css["writing-mode"] = "vertical-rl";
  if (text(own, "vert") === "vert270") css.transform = "rotate(180deg)";
  const made = node("td", { style: css });
  if (words?.tag === "p") { made.kids = words.kids; made.style = { ...css, ...words.style }; made.attrs = words.attrs; }
  else if (words) {
    words.cls = [];
    made.kids = [words];
  }
  return made;
}
