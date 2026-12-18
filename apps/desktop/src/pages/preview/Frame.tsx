import { band } from "./capture";
import { useLayoutEffect, useRef, useState, type ReactNode, type PointerEvent } from "react";
import type { Point, Region, Pin, Size } from "./model";

export function Frame({ size, fit, marking, children }: { size: Size; fit: boolean; marking?: boolean; children: ReactNode }) {
  const holder = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const node = holder.current!;
    function measure() {
      const w = node.clientWidth, h = node.clientHeight;
      setScale(fit && w && h ? Math.min(1, Math.max(0.01, Math.min((w - 40) / size.width, (h - 40) / size.height))) : 1);
    }
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [fit, size]);
  return <div ref={holder} className="relative min-h-40 min-w-0 flex-1 overflow-auto rounded-xl border bg-muted/50"
    style={{ backgroundImage: "radial-gradient(var(--border) 0.8px, transparent 0.8px)", backgroundSize: "16px 16px" }}>
    <div className="grid min-h-full w-max min-w-full place-items-center p-4">
      <div className="relative rounded-sm shadow-md" style={{ width: size.width * scale, height: size.height * scale }}>
        {marking && <>
          <div className="absolute inset-x-0 bottom-full h-2.5" style={{ background:band }} />
          <div className="absolute inset-x-0 top-full h-2.5" style={{ background:band }} />
        </>}
        <div className="absolute left-0 top-0 origin-top-left overflow-hidden bg-white"
          style={{ ...size, transform: `scale(${scale})` }}>{children}</div>
      </div>
    </div>
  </div>;
}

function rectangle(a: Point, b: Point, size: Size): Region {
  return {
    x: Math.min(a.x, b.x, size.width - 1),
    y: Math.min(a.y, b.y, size.height - 1),
    width: Math.max(1, Math.abs(a.x - b.x)), height: Math.max(1, Math.abs(a.y - b.y)),
  };
}

export function Shield({ size, pins, add }: { size: Size; pins: Pin[]; add(region: Region): void }) {
  const [drag, setDrag] = useState<{ pointer: number; start: Point; region: Region }>();
  function point(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(size.width, Math.round((event.clientX - bounds.left) * size.width / (bounds.width || size.width)))),
      y: Math.max(0, Math.min(size.height, Math.round((event.clientY - bounds.top) * size.height / (bounds.height || size.height)))),
    };
  }
  return <div aria-label="Select region" className="absolute inset-0 touch-none cursor-crosshair select-none"
    onPointerDown={event => {
      if (event.button !== 0 || drag) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      const start = point(event);
      setDrag({ pointer: event.pointerId, start, region: rectangle(start, start, size) });
    }}
    onPointerMove={event => {
      if (drag && drag.pointer === event.pointerId) setDrag({ ...drag, region: rectangle(drag.start, point(event), size) });
    }}
    onLostPointerCapture={() => setDrag(undefined)}
    onPointerCancel={() => setDrag(undefined)}
    onPointerUp={event => {
      if (!drag || drag.pointer !== event.pointerId) return;
      add(rectangle(drag.start, point(event), size));
      setDrag(undefined);
    }}>
    {[...pins.map(pin => pin.region), ...(drag ? [drag.region] : [])].map(({ x, y, width, height }, i) =>
      <div key={i} className="pointer-events-none absolute border-2 border-teal-500 bg-teal-400/20"
        style={{ left: x, top: y, width, height }}>
        <span className="absolute -translate-y-1/2 -translate-x-1/2 rounded-full bg-teal-700 text-sm font-bold px-2 py-0.5 text-white">{i + 1}</span>
      </div>)}
  </div>;
}
