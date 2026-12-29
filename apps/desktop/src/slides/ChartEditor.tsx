import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { IconPlus, IconX } from "@tabler/icons-react";

import { selectClass } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { KINDS, chartOf, parseNumber, type ChartKind, type Sheet } from "./chart-data";
import { pastedCells, withCells } from "./chart-paste";

const NAMES: Record<ChartKind, string> = { column: "Columns", bar: "Bars", stacked: "Stacked columns", line: "Lines", area: "Area", pie: "Pie", donut: "Donut" };
const PARTS = 6;
const put = (row: string[], at: number, text: string) => row.map((cell, column) => column === at ? text : cell);

interface Props {
  sheet: Sheet;
  lang: string;
  /** Changes when the slide was drawn anew from the file. */
  drawn: string;
  /** Shows these numbers on the slide. */
  show(sheet: Sheet): void;
  done(sheet: Sheet): void;
  cancel(): void;
}

function advice({ kind, cells }: Sheet, lang: string): string | null {
  const { series, categories } = chartOf({ kind, cells, title: "", unit: "", mark: "" }, lang);
  if (kind !== "pie" && kind !== "donut") return null;
  const values = series[0]?.values ?? [];
  if (values.some((value) => value !== null && value < 0)) return "Numbers below zero are shown as columns.";
  if (series.length > 1) return "Only the first column of numbers is shown.";
  return categories.length > PARTS ? "So many parts are easier to compare as bars." : null;
}

/** The numbers of a chart, in a small table under its slide. */
export function ChartEditor({ sheet: first, lang, drawn, show, done, cancel }: Props) {
  const [sheet, setSheet] = useState(first);
  const [past, setPast] = useState<Sheet[]>([]);
  const [next, setNext] = useState<Sheet[]>([]);
  const last = useRef("");
  const box = useRef<HTMLDivElement>(null);
  const closed = useRef(false);
  const { cells } = sheet;
  const wide = cells[0]!.length;
  const { series, categories } = chartOf(sheet, lang);
  const marks = [...new Set((series.length > 1 ? series.map(({ name }) => name) : categories).filter(Boolean))];

  const draw = useEffectEvent(() => show(sheet));
  useLayoutEffect(() => { draw(); }, [sheet, drawn]);

  /** Letters typed one after another in the same field are taken back together. */
  const change = (part: Partial<Sheet>, where = "") => {
    if (!where || where !== last.current) setPast([...past, sheet]);
    last.current = where;
    setNext([]);
    setSheet({ ...sheet, ...part });
  };
  const back = (from: Sheet[], to: Sheet[], put: (list: Sheet[]) => void, take: (list: Sheet[]) => void) => {
    const found = from.at(-1);
    if (!found) return;
    last.current = "";
    take(from.slice(0, -1));
    put([...to, sheet]);
    setSheet(found);
  };
  const finish = (keep: boolean) => {
    if (closed.current) return;
    closed.current = true;
    // What was highlighted may have gone from the table.
    if (keep) done(sheet !== first && !marks.includes(sheet.mark) ? { ...sheet, mark: "" } : sheet);
    else cancel();
  };
  const leave = useEffectEvent(() => {
    // The slide or the panel goes away. What was written stays.
    if (!closed.current && sheet !== first) finish(true);
  });
  useEffect(() => () => leave(), []);

  const go = useRef<[number, number] | null>(null);
  const focus = (row: number, column: number) => {
    const target = box.current?.querySelector<HTMLInputElement>(`[data-cell="${row}-${column}"]`);
    target?.focus();
    target?.select();
    return Boolean(target);
  };
  useLayoutEffect(() => {
    if (go.current && focus(...go.current)) go.current = null;
  });
  const begin = useEffectEvent(() => {
    box.current?.scrollIntoView?.({ block: "nearest" });
    // On a phone the keyboard would cover the slide before anything was asked for.
    if (window.matchMedia?.("(pointer: coarse)").matches) box.current?.focus({ preventScroll: true });
    else focus(1, 1);
  });
  useEffect(() => begin(), []);

  const addRow = () => { change({ cells: [...cells, cells[0]!.map(() => "")] }); go.current = [cells.length, 0]; };
  const addColumn = () => { change({ cells: cells.map((row) => [...row, ""]) }); go.current = [0, wide]; };
  const removeRow = (at: number) => { change({ cells: cells.filter((_, row) => row !== at) }); go.current = [Math.min(at, cells.length - 2), 0]; };
  const removeColumn = (at: number) => { change({ cells: cells.map((row) => row.filter((_, column) => column !== at)) }); go.current = [0, Math.min(at, wide - 2)]; };

  const onKey = (event: KeyboardEvent<HTMLElement>) => {
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (event.nativeEvent.isComposing) return;
    if (command && !event.altKey && (key === "z" || key === "y")) {
      if (key === "z" && !event.shiftKey) back(past, next, setNext, setPast);
      else back(next, past, setPast, setNext);
    } else if (command && (key === "s" || key === "enter")) finish(true);
    else if (event.key === "Escape") finish(false);
    else {
      // The slides behind listen to the arrows too.
      if (!command) event.stopPropagation();
      const input = event.target as HTMLElement;
      const at = input.dataset["cell"]?.split("-").map(Number);
      if (!at || !(input instanceof HTMLInputElement) || command || event.altKey || event.shiftKey) return;
      const [row, column] = at as [number, number];
      const edge = input.selectionStart === input.selectionEnd || input.selectionEnd! - input.selectionStart! === input.value.length;
      const target: [number, number] | undefined = event.key === "Enter" || event.key === "ArrowDown" ? [row + 1, column] : event.key === "ArrowUp" ? [row - 1, column]
        : event.key === "ArrowLeft" && edge && !input.selectionStart ? [row, column - 1] : event.key === "ArrowRight" && edge && input.selectionEnd === input.value.length ? [row, column + 1] : undefined;
      if (!target) return;
      event.preventDefault();
      if (!focus(...target) && event.key === "Enter" && row === cells.length - 1) {
        change({ cells: [...cells, cells[0]!.map(() => "")] });
        go.current = [row + 1, column];
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  const paste = (event: ClipboardEvent<HTMLElement>) => {
    const at = (event.target as HTMLElement).dataset["cell"]?.split("-").map(Number);
    const incoming = at && pastedCells(event.clipboardData.getData("text/plain"));
    if (!incoming) return;
    event.preventDefault();
    change({ cells: withCells(cells, incoming, at[0]!, at[1]!, lang) });
  };

  const wrong = (text: string) => text.trim() !== "" && parseNumber(text, lang) === null;
  const bad = cells.slice(1).flatMap((row) => row.slice(1)).find(wrong);
  const said = bad === undefined ? advice(sheet, lang) : null;
  const field = "h-8 rounded-[8px] bg-transparent text-[13px]! hover:bg-input/40 focus-visible:bg-background pointer-coarse:h-10 pointer-coarse:text-base!";
  const label = "flex min-w-0 flex-col gap-1 text-[13px] text-muted-foreground";
  const control = "h-8 text-[13px]! text-foreground pointer-coarse:h-10 pointer-coarse:text-base!";
  const cross = "size-6 shrink-0 p-0 text-muted-foreground/70 hover:text-foreground pointer-coarse:size-10";
  return (
    <div ref={box} role="group" aria-label="Numbers in the chart" tabIndex={-1} onKeyDown={onKey} onPaste={paste} className="mt-3 max-w-[46rem] scroll-mb-4 text-[13px] outline-none">
      <div className="grid grid-cols-[1fr_1fr] gap-2 sm:grid-cols-[10rem_1fr_5rem_9rem]">
        <label className={label}>Type
          <select className={cn(selectClass, control)} value={sheet.kind} onChange={(event) => change({ kind: event.target.value as ChartKind })}>
            {KINDS.map((kind) => <option key={kind} value={kind}>{NAMES[kind]}</option>)}
          </select>
        </label>
        <label className={label}>Title<Input className={control} value={sheet.title} placeholder="None" onChange={(event) => change({ title: event.target.value }, "title")} /></label>
        <label className={label}>Unit<Input className={control} value={sheet.unit} placeholder="%, kr" onChange={(event) => change({ unit: event.target.value }, "unit")} /></label>
        <label className={label}>Highlight
          <select className={cn(selectClass, control)} value={marks.includes(sheet.mark) ? sheet.mark : ""} onChange={(event) => change({ mark: event.target.value })}>
            <option value="">Nothing</option>
            {marks.map((name) => <option key={name}>{name}</option>)}
          </select>
        </label>
      </div>
      <div className="mt-3 max-h-[19rem] overflow-auto rounded-[10px] ring-1 ring-foreground/12">
        <table className="w-full border-collapse">
          <thead className="sticky top-0 z-10 bg-background">
            <tr className="border-b border-foreground/12">
              {cells[0]!.map((name, column) => (
                <th key={column} scope="col" className="min-w-28 p-0.5 text-left font-medium">
                  {column > 0 && <span className="flex items-center">
                    <Input className={cn(field, "font-medium")} data-cell={`0-${column}`} aria-label={`Name of column ${column}`} placeholder={`Name ${column}`} value={name}
                      onChange={(event) => change({ cells: cells.map((row, at) => at ? row : put(row, column, event.target.value)) }, `0-${column}`)} />
                    {wide > 2 && <Button variant="ghost" className={cross} aria-label={`Remove column ${name || column}`} title="Remove column" onClick={() => removeColumn(column)}><IconX className="size-3.5" /></Button>}
                  </span>}
                </th>
              ))}
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {cells.map((line, row) => row > 0 && (
              <tr key={row} className="border-b border-foreground/6 last:border-0">
                {line.map((text, column) => (
                  <td key={column} className="min-w-28 p-0.5">
                    <Input className={cn(field, column > 0 && "tabular-nums")} data-cell={`${row}-${column}`} value={text} inputMode={column ? "decimal" : undefined}
                      aria-label={column ? `${line[0] || `Row ${row}`}, ${cells[0]![column] || `column ${column}`}` : `Name of row ${row}`} placeholder={column ? undefined : "Name"}
                      aria-invalid={column > 0 && wrong(text) || undefined}
                      onChange={(event) => change({ cells: cells.map((one, at) => at === row ? put(one, column, event.target.value) : one) }, `${row}-${column}`)} />
                  </td>
                ))}
                <td className="w-8 text-center">{cells.length > 2 && <Button variant="ghost" className={cross} aria-label={`Remove ${line[0] || `row ${row}`}`} title="Remove row" onClick={() => removeRow(row)}><IconX className="size-3.5" /></Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p role="status" className={cn("min-h-5 pt-1.5", bad === undefined ? "text-muted-foreground" : "text-destructive")}>{bad !== undefined ? `“${bad}” is not a number, so it is left out.` : said ?? "Paste cells from Excel, Sheets or a CSV file anywhere in the table."}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        <Button size="sm" variant="ghost" className="pointer-coarse:h-10" onClick={addRow}><IconPlus className="size-3.5" />Row</Button>
        <Button size="sm" variant="ghost" className="pointer-coarse:h-10" onClick={addColumn}><IconPlus className="size-3.5" />Column</Button>
        <span className="ml-auto" />
        <Button size="sm" variant="ghost" className="pointer-coarse:h-10" onClick={() => finish(false)}>Cancel</Button>
        <Button size="sm" className="pointer-coarse:h-10" onClick={() => finish(true)}>Done</Button>
      </div>
    </div>
  );
}
