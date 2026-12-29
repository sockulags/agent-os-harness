import { parseNumber, square } from "./chart-data";

function split(text: string, sign: string): string[][] {
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let at = 0; at < text.length; at++) {
    const letter = text[at]!;
    const row = rows.at(-1)!;
    if (letter === '"' && (quoted || !row.at(-1))) {
      if (quoted && text[at + 1] === '"') { row[row.length - 1] += '"'; at++; } else quoted = !quoted;
    } else if (quoted) row[row.length - 1] += letter === "\n" ? " " : letter;
    else if (letter === sign) row.push("");
    else if (letter === "\n") rows.push([""]);
    else row[row.length - 1] += letter;
  }
  return rows.map((row) => row.map((cell) => cell.trim())).filter((row) => row.some(Boolean));
}

/** Cells copied from a spreadsheet or a CSV file, or null for ordinary text. */
export function pastedCells(text: string): string[][] | null {
  const plain = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  if (plain.includes("\t")) return square(split(plain, "\t"));
  const lines = plain.split("\n").filter((line) => line.trim());
  for (const sign of [";", ","]) {
    const rows = split(plain, sign);
    if (lines.length > 1 && rows[0]!.length > 1 && rows.every((row) => row.length === rows[0]!.length)) return rows;
  }
  return lines.length > 1 ? lines.map((line) => [line.trim()]) : null;
}

const MOST = { rows: 60, columns: 13 };

/** The table with the cells put in. A whole table with its names takes the place of the old one. */
export function withCells(cells: string[][], incoming: string[][], row: number, column: number, lang: string): string[][] {
  const number = (cell: string | undefined) => parseNumber(cell ?? "", lang) !== null;
  const [head = [], ...rest] = incoming;
  // Years stand above columns as names, though they are numbers.
  const name = (cell: string) => !number(cell) || /^(?:19|20)\d\d$/.test(cell);
  const named = head.length > 1 && rest.length > 0 && !number(head[0]) && head.slice(1).every(name) && rest.some((line) => line.slice(1).some(number));
  if (named) return square(incoming).slice(0, MOST.rows + 1).map((line) => line.slice(0, MOST.columns));
  const next = cells.map((line) => [...line]);
  // Rows that bring their own names begin in the first column, wherever the caret stands.
  const start = head.length > 1 && !number(head[0]) && incoming.every((line) => number(line[1])) ? 0 : column;
  incoming.forEach((line, down) => line.forEach((cell, across) => {
    if (row + down > MOST.rows || start + across >= MOST.columns) return;
    while (next.length <= row + down) next.push(next[0]!.map(() => ""));
    if (next[0]!.length <= start + across) for (const one of next) while (one.length <= start + across) one.push("");
    next[row + down]![start + across] = cell;
  }));
  return next;
}
