export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Weekdays from Monday, 1, as people say them. */
export function dayNames(days: number[]): string {
  const key = days.join("");
  if (key === "1234567") return "Every day";
  if (key === "12345") return "Weekdays";
  if (key === "67") return "Weekends";
  return days.map((day) => DAYS[day - 1]).join(", ");
}

export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** A time in the user's own zone. Without a zone in the text, it already is. */
export function moment(at: string): string {
  return new Date(at).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
