export { cn } from "cn"

/** A provider id as people read it: `claude` becomes Claude. */
export function providerName(id: string) {
  return id.charAt(0).toUpperCase() + id.slice(1);
}
