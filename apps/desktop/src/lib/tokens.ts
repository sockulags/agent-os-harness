/** Spec 71: 12k, 1.2M. */
export function tokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (count >= 1000) return `${Math.round(count / 1000)}k`;
  return String(count);
}

/** When the user's day began and when the seven days ending with it did, in milliseconds. */
export function localDays(now: Date): { today: number; week: number } {
  // The calendar does the counting, since a day is 23 or 25 hours when the clocks change.
  const start = (back: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back).getTime();
  return { today: start(0), week: start(6) };
}
