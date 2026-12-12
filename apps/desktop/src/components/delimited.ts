/** Count all records but retain only the header and the configured preview. */
export function parseDelimited(text: string, separator: "," | "\t", limit: number) {
  const rows: string[][] = [];
  let headers: string[] = [];
  let total = 0;
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let pending = false;
  let first = true;
  function endRecord() {
    if (first) {
      headers = [...row, field];
      first = false;
    } else {
      if (total < limit) rows.push([...row, field]);
      total++;
    }
    row = [];
    field = "";
    pending = false;
  }

  for (let i = text.startsWith("\uFEFF") ? 1 : 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (char === "\r" || char === "\n") {
      if (pending) endRecord();
      if (char === "\r" && text[i + 1] === "\n") i++;
    } else {
      pending = true;
      if (char === separator) {
        row.push(field);
        field = "";
      } else if (char === '"' && !field) quoted = true;
      else field += char;
    }
  }
  if (quoted) throw new Error("Unclosed quotation mark in row " + (total + (first ? 1 : 2)));
  if (pending) endRecord();
  const width = rows.reduce((max, record) => Math.max(max, record.length), headers.length);
  while (headers.length < width) headers.push("Column " + (headers.length + 1));
  return { headers, rows, total };
}
