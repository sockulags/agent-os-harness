import { IconCopy } from "@tabler/icons-react";
import { useMemo, useRef, useState, type ReactNode } from "react";

type TableProps = { children: ReactNode } | { headers: string[]; rows: string[][]; sortable?: boolean };

function Rows({ headers, rows, sortable }: Exclude<TableProps, { children: ReactNode }>) {
  const [sort, setSort] = useState<{ index: number; ascending: boolean }>();
  const ordered = useMemo(() => {
    if (!sort) return rows;
    const collator = new Intl.Collator(undefined, { numeric: true });
    const { index, ascending } = sort;
    return [...rows].sort((a, b) => collator.compare(a[index] ?? "", b[index] ?? "") * (ascending ? 1 : -1));
  }, [rows, sort]);
  return (
    <>
      <thead><tr>{headers.map((header, index) => {
        const direction = sort?.index === index ? (sort.ascending ? "ascending" : "descending") : undefined;
        return (
          <th key={index} aria-sort={direction}>
            {sortable ? (
              <button type="button" className="w-full text-left hover:text-primary" onClick={() => setSort({ index, ascending: direction !== "ascending" })}>
                {header} <span aria-hidden>{direction === "ascending" ? "↑" : direction ? "↓" : "↕"}</span>
              </button>
            ) : header}
          </th>
        );
      })}</tr></thead>
      <tbody>{ordered.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
    </>
  );
}

export function DataTable(props: TableProps) {
  const table = useRef<HTMLTableElement>(null);
  const [label, setLabel] = useState("Copy");
  async function copy() {
    if (!table.current) return;
    const html = document.createElement("table");
    const text = Array.from(table.current.rows, (row) => {
      const out = html.insertRow();
      return Array.from(row.cells, (cell) => {
        const value = (cell.querySelector("button")?.firstChild?.textContent ?? cell.textContent ?? "").trim();
        out.appendChild(document.createElement(cell.localName)).textContent = value;
        return /[\t\r\n"]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
      }).join("\t");
    }).join("\n");
    try {
      await navigator.clipboard.write([new ClipboardItem({
        "text/plain": new Blob([text], { type: "text/plain" }),
        "text/html": new Blob([html.outerHTML], { type: "text/html" }),
      })]);
      setLabel("Copied");
    } catch {
      setLabel("Copy failed");
    }
  }
  return (
    <div className="flex min-h-0 min-w-0 max-w-full flex-col overflow-hidden rounded-xl border">
      <button type="button" className="flex items-center gap-1 self-end px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground" onClick={copy} onMouseLeave={() => setLabel("Copy")}>
        <IconCopy className="size-3.5" /> {label}
      </button>
      <div className="max-h-[65vh] overflow-auto">
        <table ref={table} className="w-full border-collapse text-left text-[0.93em] [&_td]:border-t [&_td]:px-3 [&_td]:py-1.5 [&_th]:sticky [&_th]:top-0 [&_th]:bg-muted [&_th]:px-3 [&_th]:py-2 [&_th]:whitespace-nowrap">
          {"children" in props ? props.children : <Rows {...props} />}
        </table>
      </div>
    </div>
  );
}
