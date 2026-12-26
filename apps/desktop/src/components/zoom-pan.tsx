import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

type Pose = { scale: number; x: number; y: number };

// With the content's natural size, start at full size along the roomier side and show the start
// of the other side, so text opens readable instead of shrunk to fit.
function opening(size: { width: number; height: number }, box: { width: number; height: number }, mode: "read" | "fit"): Pose {
  if (!box.width || !box.height) return { scale: 1, x: 0, y: 0 };
  const across = (box.width - 32) / size.width;
  const down = (box.height - 32) / size.height;
  const scale = Math.max(0.1, Math.min(1, mode === "fit" ? Math.min(across, down) : Math.max(across, down)));
  const spill = (content: number, room: number) => Math.max(0, (content * scale - room) / 2 + 16);
  return { scale, x: spill(size.width, box.width), y: spill(size.height, box.height) };
}

export function ZoomPan({ children, size }: { children: ReactNode; size?: { width: number; height: number } }) {
  const [pose, setPose] = useState<Pose>({ scale: 1, x: 0, y: 0 });
  const start = useRef<Pose>({ scale: 1, x: 0, y: 0 });
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const width = size?.width ?? 0;
  const height = size?.height ?? 0;
  const measure = () => ({ width: box.current?.clientWidth ?? 0, height: box.current?.clientHeight ?? 0 });
  useLayoutEffect(() => {
    if (!width || !height) return;
    start.current = opening({ width, height }, measure(), "read");
    setPose(start.current);
  }, [width, height]);
  function zoom(factor: number) {
    setPose((prev) => {
      const scale = Math.min(12, Math.max(0.1, prev.scale * factor));
      return { scale, x: prev.x * scale / prev.scale, y: prev.y * scale / prev.scale };
    });
  }
  return (
    <div ref={box} className="relative size-full overflow-hidden" onClick={(event) => event.stopPropagation()}>
      <div
        className="size-full cursor-grab touch-none select-none active:cursor-grabbing"
        onWheel={(event) => {
          // Ctrl or a pinch zooms; a plain wheel or two fingers move the picture.
          if (event.ctrlKey || !size) zoom(Math.exp(-event.deltaY * 0.002));
          else setPose((prev) => ({ ...prev, x: prev.x - event.deltaX, y: prev.y - event.deltaY }));
        }}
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
      <div className="absolute inset-x-0 bottom-3 mx-auto flex w-fit rounded-full bg-black/80 text-sm text-white shadow [&_button]:px-3 [&_button]:py-1.5 pointer-coarse:[&_button]:min-h-10 pointer-coarse:[&_button]:min-w-11">
        <button type="button" aria-label="Zoom out" onClick={() => zoom(0.8)}>−</button>
        <button type="button" aria-label="Reset zoom" onClick={() => setPose(start.current)}>{Math.round(pose.scale * 100)}%</button>
        <button type="button" aria-label="Zoom in" onClick={() => zoom(1.25)}>+</button>
        {size && <button type="button" aria-label="Fit" onClick={() => setPose(opening(size, measure(), "fit"))}>Fit</button>}
      </div>
    </div>
  );
}
