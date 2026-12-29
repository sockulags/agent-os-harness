import { IconPhotoOff, IconZoomIn } from "@tabler/icons-react";
import { useContext, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { MediaFile } from "../../contracts/MediaFile";
import { baseName, cn } from "@/lib/utils";
import { MediaContext, Viewer } from "../media";
import { useViewer } from "../viewer-context";
import { drawAmount, keepDrawn } from "./dots";
import { Handle, PartFrame, STAGE, SURFACE } from "./frame";
import { pictureNamed, PicturesContext } from "./pictures";
import { scrub } from "./scrub";
import type { DifferenceSpec, Side } from "./spec";

/** A picture is never wider than itself, nor so tall that the handle and the text part ways. */
function room(shape: MediaFile["shape"] | undefined): CSSProperties {
  const [width, height] = shape ?? [16, 10];
  return { aspectRatio: `${width} / ${height}`, width: `min(100%, ${shape ? `${width}px, ` : ""}${(32 * width / height).toFixed(2)}rem)` };
}

function Picture({ side, file }: { side: Side; file: MediaFile | undefined }) {
  const { src } = useContext(MediaContext);
  if (file) return <img src={src(file.path)} alt={side.label} draggable={false} className="pointer-events-none absolute inset-0 size-full object-contain object-top" />;
  return (
    <span className="absolute inset-0 grid place-content-center justify-items-center gap-1 p-4 text-center text-sm text-muted-foreground">
      <IconPhotoOff aria-hidden className="size-5" />{baseName(side.image!)} was not found
    </span>
  );
}

function End({ side, unit, right }: { side: Side; unit?: string; right?: boolean }) {
  return (
    <span className={cn("min-w-0", right && "text-right")}>
      <span className="block text-[0.8125rem] text-muted-foreground">{side.label}</span>
      {side.amount !== undefined && <span className="block"><b className="font-semibold tabular-nums">{side.amount.toLocaleString()}</b>{unit && ` ${unit}`}</span>}
    </span>
  );
}

export function Difference({ spec }: { spec: DifferenceSpec }) {
  const { title, before, after, unit, say } = spec;
  const files = useContext(PicturesContext);
  const old = before.image ? pictureNamed(files, before.image) : undefined;
  const now = after.image ? pictureNamed(files, after.image) : undefined;
  const stage = useRef<HTMLDivElement>(null);
  const clip = useRef<HTMLDivElement>(null);
  const counter = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const openViewer = useViewer();
  const shown = [old, now].filter((file) => file !== undefined);
  const pictures = Boolean(before.image);
  useLayoutEffect(() => scrub(stage.current!, {
    start: pictures ? 0.3 : 0.5,
    say: (share) => `${share}% ${before.label}, ${100 - share}% ${after.label}`,
    // The old side slides out while what is in it slides back, so nothing is laid out or painted again.
    draw(x, _, width) {
      clip.current!.style.transform = `translate3d(${(x - 1) * width}px,0,0)`;
      counter.current!.style.transform = `translate3d(${(1 - x) * width}px,0,0)`;
      handle.current!.style.transform = `translate3d(${x * width}px,0,0)`;
    },
  }), [pictures, before.label, after.label]);
  useLayoutEffect(() => {
    if (before.amount === undefined || after.amount === undefined) return;
    const amounts = [before.amount, after.amount], canvases = [...stage.current!.querySelectorAll("canvas")];
    const whole = amounts.every(Number.isInteger);
    // The new side is first in the page, since the old one lies over it.
    return keepDrawn(stage.current!, () => canvases.forEach((canvas, i) => drawAmount(canvas, amounts[1 - i]!, Math.max(...amounts), whole)));
  }, [before.amount, after.amount]);
  const amount = (colour: string) => <canvas aria-hidden className={cn("pointer-events-none absolute inset-0 size-full", colour)} />;
  return (
    <PartFrame title={title} actions={shown.length > 0 && (
      <button type="button" aria-label="Open pictures" title="Open pictures"
        onClick={() => openViewer(title, { type: "gallery", files: shown, start: 0, total: shown.length }, () => setOpen(true))}>
        <IconZoomIn aria-hidden className="size-4" />
      </button>
    )}>
      <div style={pictures ? { width: room((now ?? old)?.shape).width } : undefined}>
        <div className="mb-1.5 flex justify-between gap-4"><End side={before} unit={unit} /><End side={after} unit={unit} right /></div>
        <div ref={stage} role="slider" tabIndex={0} aria-label={`${before.label} or ${after.label}`}
          className={cn(STAGE, SURFACE, "bg-background dark:bg-background", !pictures && "h-[10.5rem]")}
          style={pictures ? { aspectRatio: room((now ?? old)?.shape).aspectRatio } : undefined}>
          {pictures ? <Picture side={after} file={now} /> : amount("text-primary")}
          <div ref={clip} className="absolute inset-0 overflow-hidden bg-background will-change-transform">
            <div ref={counter} className="absolute inset-0 will-change-transform">
              {pictures ? <Picture side={before} file={old} /> : amount("text-muted-foreground/70")}
            </div>
          </div>
          <Handle ref={handle} line className="bottom-3" />
        </div>
      </div>
      {say && <p className="mt-2 text-pretty">{say}</p>}
      {open && <Viewer files={shown} total={shown.length} start={0} onClose={() => setOpen(false)} />}
    </PartFrame>
  );
}
