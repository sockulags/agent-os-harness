// One clock draws everything that moves, and stops when nothing does.
type Draw = (seconds: number) => boolean;
const live = new Set<Draw>();
let last = 0;
let ticking = false;

function tick(now: number) {
  const seconds = Math.min(0.05, (now - last) / 1000);
  last = now;
  for (const draw of [...live]) if (!draw(seconds)) live.delete(draw);
  ticking = live.size > 0;
  if (ticking) requestAnimationFrame(tick);
}

export function wake(draw: Draw) {
  live.add(draw);
  if (ticking) return;
  ticking = true;
  last = performance.now();
  requestAnimationFrame(tick);
}

export const sleep = (draw: Draw) => { live.delete(draw); };

const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** A critically damped spring: it catches up without swinging past, at any frame rate. */
export class Spring {
  x: number;
  to: number;
  private speed = 0;
  constructor(x: number) { this.x = this.to = x; }
  /** Moves towards `to` and says whether there is more to do. */
  step(seconds: number, stiffness: number): boolean {
    const away = this.x - this.to;
    const push = (this.speed + stiffness * away) * seconds;
    const fade = Math.exp(-stiffness * seconds);
    this.speed = (this.speed - stiffness * push) * fade;
    this.x = this.to + (away + push) * fade;
    if (!calm() && (Math.abs(this.x - this.to) >= 0.0004 || Math.abs(this.speed) >= 0.01)) return true;
    this.x = this.to;
    this.speed = 0;
    return false;
  }
}
