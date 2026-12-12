import { useRef, useState, type ReactNode } from "react";

export function ZoomPan({ children }: { children: ReactNode }) {
  const [pose, setPose] = useState({ scale: 1, x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number } | null>(null);
  function zoom(factor: number) {
    setPose((prev) => {
      const scale = Math.min(12, Math.max(0.25, prev.scale * factor));
      return { scale, x: prev.x * scale / prev.scale, y: prev.y * scale / prev.scale };
    });
  }
  return (
    <div className="relative size-full overflow-hidden" onClick={(event) => event.stopPropagation()}>
      <div
        className="size-full cursor-grab touch-none select-none active:cursor-grabbing"
        onWheel={(event) => zoom(Math.exp(-event.deltaY * 0.002))}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX - pose.x, y: event.clientY - pose.y };
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onPointerMove={(event) => {
          if (drag.current) setPose({ ...pose, x: event.clientX - drag.current.x, y: event.clientY - drag.current.y });
        }}
      >
        <div className="pointer-events-none flex size-full items-center justify-center" style={{ transform: `translate(${pose.x}px, ${pose.y}px) scale(${pose.scale})` }}>
          {children}
        </div>
      </div>
      <div className="absolute inset-x-0 bottom-3 mx-auto flex w-fit rounded-full bg-black/80 text-sm text-white shadow [&_button]:px-3 [&_button]:py-1.5">
        <button type="button" aria-label="Zoom out" onClick={() => zoom(0.8)}>−</button>
        <button type="button" aria-label="Reset zoom" onClick={() => setPose({ scale: 1, x: 0, y: 0 })}>{Math.round(pose.scale * 100)}%</button>
        <button type="button" aria-label="Zoom in" onClick={() => zoom(1.25)}>+</button>
      </div>
    </div>
  );
}
