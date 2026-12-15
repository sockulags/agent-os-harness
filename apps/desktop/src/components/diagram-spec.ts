// A `diagram` fence holds JSON that names boxes and arrows; Harness does the layout, so the
// drawing always fits the thread and its text stays at reading size.

export type NodeKind = "step" | "store" | "terminal" | "decision" | "external";
export type SpecGroup = { id: string; label: string; note?: string };
export type SpecNode = { id: string; label: string; note?: string; group?: string; kind: NodeKind; accent: boolean };
export type SpecEdge = { from: string; to: string; label?: string; dashed: boolean };
export type DiagramSpec = {
  title: string;
  description?: string;
  groups: SpecGroup[];
  nodes: SpecNode[];
  edges: SpecEdge[];
};

const KINDS: NodeKind[] = ["step", "store", "terminal", "decision", "external"];
export const MAX_NODES = 60;

function text(value: unknown, where: string, required: boolean): string | undefined {
  if (value === undefined || value === null || value === "") {
    if (required) throw new Error(`${where} is missing.`);
    return undefined;
  }
  if (typeof value !== "string" && typeof value !== "number") throw new Error(`${where} must be text.`);
  const clean = String(value).replace(/\s+/g, " ").trim();
  if (!clean && required) throw new Error(`${where} is empty.`);
  return clean || undefined;
}

function list(value: unknown, where: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${where} must be a list.`);
  return value;
}

function object(value: unknown, where: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${where} must be an object.`);
  return value as Record<string, unknown>;
}

// "a -> b", "a -> b: label", "a --> b" (dashed).
function edgeText(value: string, where: string): SpecEdge {
  const match = /^\s*([^\s:>-][^:>]*?)\s*(-->|->)\s*([^:]+?)\s*(?::\s*(.+))?$/.exec(value);
  if (!match) throw new Error(`${where} must look like "a -> b: label".`);
  return { from: match[1]!, to: match[3]!, label: match[4]?.trim() || undefined, dashed: match[2] === "-->" };
}

export function parseDiagram(source: string): DiagramSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch (error) {
    throw new Error("A diagram block holds JSON: " + (error instanceof Error ? error.message : String(error)));
  }
  const root = object(raw, "The diagram");
  const groups = list(root.groups, "groups").map((value, at) => {
    const group = object(value, `groups[${at}]`);
    return { id: text(group.id, `groups[${at}].id`, true)!, label: text(group.label ?? group.id, `groups[${at}].label`, true)!, note: text(group.note, `groups[${at}].note`, false) };
  });
  const groupIds = new Set(groups.map((group) => group.id));
  if (groupIds.size !== groups.length) throw new Error("Two groups share an id.");
  const nodes = list(root.nodes, "nodes").map((value, at): SpecNode => {
    const node = object(value, `nodes[${at}]`);
    const id = text(node.id, `nodes[${at}].id`, true)!;
    const group = text(node.group, `nodes[${at}].group`, false);
    if (group && !groupIds.has(group)) throw new Error(`Node "${id}" names group "${group}", which is not in groups.`);
    const kind = (text(node.kind, `nodes[${at}].kind`, false) ?? "step") as NodeKind;
    if (!KINDS.includes(kind)) throw new Error(`Node "${id}" has kind "${kind}"; use one of ${KINDS.join(", ")}.`);
    return { id, label: text(node.label ?? node.id, `nodes[${at}].label`, true)!, note: text(node.note, `nodes[${at}].note`, false), group, kind, accent: node.accent === true };
  });
  if (!nodes.length) throw new Error("A diagram needs at least one node.");
  if (nodes.length > MAX_NODES) throw new Error(`A diagram holds at most ${MAX_NODES} nodes; split it into an overview and details.`);
  const nodeIds = new Set(nodes.map((node) => node.id));
  if (nodeIds.size !== nodes.length) throw new Error("Two nodes share an id.");
  const edges = list(root.edges, "edges").map((value, at): SpecEdge => {
    const where = `edges[${at}]`;
    let edge: SpecEdge;
    if (typeof value === "string") edge = edgeText(value, where);
    else {
      const item = object(value, where);
      edge = { from: text(item.from, `${where}.from`, true)!, to: text(item.to, `${where}.to`, true)!, label: text(item.label, `${where}.label`, false), dashed: item.dashed === true };
    }
    for (const end of [edge.from, edge.to]) if (!nodeIds.has(end)) throw new Error(`${where} names "${end}", which is not a node id.`);
    return edge;
  }).filter((edge) => edge.from !== edge.to);
  return {
    title: text(root.title, "title", false) ?? "Diagram",
    description: text(root.description, "description", false),
    groups,
    nodes,
    edges,
  };
}
