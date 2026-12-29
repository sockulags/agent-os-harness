/** Small helpers for the XML in a PowerPoint file. Names are matched without their prefix. */

export function readXml(text: string): Element | null {
  // Office never writes a document type, and one can make a small file unfold into a huge one.
  if (/<!DOCTYPE/i.test(text)) return null;
  const root = new DOMParser().parseFromString(text, "application/xml").documentElement;
  return root && root.localName !== "parsererror" && !root.querySelector("parsererror") ? root : null;
}

/** The children, with the simpler of two ways where a file holds both. */
export function kids(node: Element | null | undefined, name?: string): Element[] {
  const found: Element[] = [];
  for (const child of node?.children ?? []) {
    if (child.localName === "AlternateContent") {
      const ways = [...child.children].reverse();
      const way = ways.find((one) => one.localName === "Fallback" && one.children.length) ?? ways.find((one) => one.children.length);
      found.push(...kids(way, name));
    } else if (!name || child.localName === name) found.push(child);
  }
  return found;
}

/** Follows the names down: `kid(shape, "nvSpPr", "cNvPr")`. */
export function kid(node: Element | null | undefined, ...names: string[]): Element | null {
  let at: Element | null = node ?? null;
  for (const name of names) {
    if (!at) return null;
    at = kids(at, name)[0] ?? null;
  }
  return at;
}

export function all(node: Element | null | undefined, name: string): Element[] {
  return node ? [...node.getElementsByTagNameNS("*", name)] : [];
}

export const text = (node: Element | null | undefined, name: string) => node?.getAttribute(name) ?? null;

export function num(node: Element | null | undefined, name: string): number | null {
  const value = node?.getAttribute(name);
  if (!value) return null;
  const number = Number(value.replace(/%$/, "")) * (value.endsWith("%") ? 1000 : 1);
  return Number.isFinite(number) ? number : null;
}

export function flag(node: Element | null | undefined, name: string): boolean | null {
  const value = node?.getAttribute(name);
  return value === null || value === undefined ? null : value === "1" || value === "true";
}

/** The relation a node names, such as `r:embed`. */
export const relation = (node: Element | null | undefined, name: string) =>
  [...node?.attributes ?? []].find((one) => one.localName === name && /relationships/.test(one.namespaceURI ?? ""))?.value ?? null;
