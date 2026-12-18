import type { Pin, Region, Size } from "./model";

export const roles = ["button", "link", "textbox", "checkbox", "radio", "combobox", "slider", "tab", "switch", "menuitem", "heading", "img"];
// The sandbox can lie. Only bounded geometry and known roles cross this boundary.
export function reportedControl(data: unknown, pin: Pin, size: Size): Pin {
  if (!data || typeof data !== "object") return pin;
  const { x, y, width, height, role } = data as Region & { role: string };
  if (!roles.includes(role) || ![x, y, width, height].every(Number.isInteger)
    || x < 0 || y < 0 || width < 1 || height < 1 || x + width > size.width || y + height > size.height
    || pin.region.x < x || pin.region.x >= x + width || pin.region.y < y || pin.region.y >= y + height) return pin;
  return { ...pin, role, region: { x, y, width, height } };
}

export function issueCounts(input: unknown) {
  if (!input || typeof input !== "object") return "";
  const { errors, resources } = input as Record<string, number>;
  const count = (n: unknown) => Number.isSafeInteger(n) && Number(n) > 0 ? Math.min(999, Number(n)) : 0;
  const raw = (input as {statuses?:unknown}).statuses;
  const codes = Array.isArray(raw) ? raw.slice(0,6).filter(code => Number.isInteger(code) && code >= 400 && code < 600) : [];
  if (!count(errors) && !count(resources) && !codes.length) return "";
  return `Reported by preview · ${count(errors)} script or console errors · ${count(resources)} resource failures${codes.length ? " · HTTP " + codes.join(", ") : ""}`;
}
