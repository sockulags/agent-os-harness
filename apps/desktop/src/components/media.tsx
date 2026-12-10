import {
  IconChevronLeft,
  IconChevronRight,
  IconCopy,
  IconFileText,
  IconMovie,
  IconFolder,
  IconFolderOpen,
  IconPaperclip,
  IconPhoto,
  IconPlayerPlayFilled,
  IconX,
} from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/utils";

export interface MediaImage {
  /** The path as the agent wrote it, shown in the viewer. */
  path: string;
  /** What the webview loads. */
  src: string;
  video?: boolean;
}

function fileName(path: string) {
  return path.split(/[\\/]/).pop() ?? path;
}

/** Hairline frame shared by thumbnails, so they read as one family with the code blocks. */
const frame = "overflow-hidden rounded-xl bg-muted ring-1 ring-black/[0.07] dark:ring-white/[0.08]";

/** A quiet row of thumbnails under a message: the first few, then a count of the rest. */
export function MediaStrip({ images, folder, total, max = 4, onOpen }: { images: MediaImage[]; folder?: string; total?: number; max?: number; onOpen(index: number): void }) {
  const count = total ?? images.length;
  const shown = images.slice(0, max);
  const rest = count - shown.length;
  return (
    <div className="flex flex-col gap-1.5" data-kind="media">
      {folder && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <IconFolder className="size-3.5" />
          <span className="font-mono">{folder}</span>
          <span className="text-muted-foreground/70">· {count} images</span>
        </div>
      )}
      <div className="flex gap-2">
        {shown.map((image, index) => (
          <button
            key={image.path}
            type="button"
            title={image.path}
            onClick={() => onOpen(index)}
            className={cn(frame, "group relative aspect-[16/10] w-40 shrink-0 cursor-zoom-in transition hover:ring-primary/50")}
          >
            <img src={image.src} alt={fileName(image.path)} className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]" />
            {image.video && (
              <span className="absolute inset-0 grid place-items-center">
                <span className="grid size-8 place-items-center rounded-full bg-black/55 text-white backdrop-blur">
                  <IconPlayerPlayFilled className="size-3.5" />
                </span>
              </span>
            )}
          </button>
        ))}
        {rest > 0 && (
          <button type="button" onClick={() => onOpen(shown.length)} className={cn(frame, "grid aspect-[16/10] w-16 shrink-0 place-items-center text-sm text-muted-foreground hover:text-foreground")}>
            +{rest}
          </button>
        )}
      </div>
    </div>
  );
}

/** One image on its own, larger: a single screenshot the agent points at. */
export function MediaSingle({ image, onOpen }: { image: MediaImage; onOpen(): void }) {
  return (
    <button type="button" title={image.path} onClick={onOpen} className={cn(frame, "block max-w-md cursor-zoom-in transition hover:ring-primary/50")}>
      <img src={image.src} alt={fileName(image.path)} className="max-h-72 w-full object-cover object-top" />
    </button>
  );
}

/** A file that is not an image: icon, name and size; a click opens it in Windows' own app. */
export function FileChip({ path, size }: { path: string; size: string }) {
  return (
    <button
      type="button"
      title={path}
      className="flex w-fit max-w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left ring-1 ring-black/[0.07] transition-colors hover:bg-muted dark:ring-white/[0.08]"
    >
      {/\.(mp4|webm|mov)$/i.test(path) ? <IconMovie className="size-4 shrink-0 text-muted-foreground" /> : <IconFileText className="size-4 shrink-0 text-muted-foreground" />}
      <span className="truncate text-sm">{fileName(path)}</span>
      <span className="shrink-0 text-xs text-muted-foreground">{size}</span>
    </button>
  );
}

/** A change the agent made: one quiet line that opens to the diff. */
export function DiffFold({ file, added, removed, children, open }: { file: string; added: number; removed: number; children: React.ReactNode; open?: boolean }) {
  return (
    <details className="group" data-kind="diff" open={open}>
      <summary className="flex w-fit max-w-full cursor-pointer list-none items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-xs text-muted-foreground transition-colors select-none hover:bg-muted hover:text-foreground [&::-webkit-details-marker]:hidden">
        <IconChevronRight className="size-3 shrink-0 transition-transform group-open:rotate-90" />
        <span className="font-mono text-foreground/80">{file}</span>
        <span className="text-emerald-600 dark:text-emerald-400">+{added}</span>
        <span className="text-red-600 dark:text-red-400">−{removed}</span>
      </summary>
      <div className="mt-1.5">{children}</div>
    </details>
  );
}

/** The viewer: one image large over the thread, arrows to page, Esc to close. */
export function Lightbox({ images, total, start, onClose }: { images: MediaImage[]; total?: number; start: number; onClose(): void }) {
  const [index, setIndex] = useState(start);
  const image = images[index];
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowRight") setIndex((i) => Math.min(images.length - 1, i + 1));
      if (event.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [images.length, onClose]);
  if (!image) return null;
  const button = "grid size-9 place-items-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white";
  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col bg-stone-950/85 backdrop-blur-md" role="dialog" aria-label="Image viewer" onClick={onClose}>
      <div className="flex h-12 shrink-0 items-center gap-3 px-5 text-sm text-white/70" onClick={(event) => event.stopPropagation()}>
        <IconPhoto className="size-4" />
        <span className="truncate font-mono text-xs text-white/90">{image.path}</span>
        <span className="text-xs">
          {index + 1} / {total ?? images.length}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button type="button" className={cn(button, "flex h-8 w-auto items-center gap-1.5 px-3 text-xs")}>
            <IconFolderOpen className="size-4" /> Show in folder
          </button>
          <button type="button" className={cn(button, "flex h-8 w-auto items-center gap-1.5 px-3 text-xs")}>
            <IconCopy className="size-4" /> Copy path
          </button>
          <button type="button" className={button} aria-label="Close" onClick={onClose}>
            <IconX className="size-4" />
          </button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-center gap-4 px-5 pb-4">
        <button type="button" className={button} aria-label="Previous" onClick={(event) => (event.stopPropagation(), setIndex((i) => Math.max(0, i - 1)))}>
          <IconChevronLeft className="size-5" />
        </button>
        <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center self-stretch">
          <img src={image.src} alt={fileName(image.path)} className="max-h-full max-w-full rounded-lg shadow-2xl ring-1 ring-white/10" onClick={(event) => event.stopPropagation()} />
        </div>
        <button type="button" className={button} aria-label="Next" onClick={(event) => (event.stopPropagation(), setIndex((i) => Math.min(images.length - 1, i + 1)))}>
          <IconChevronRight className="size-5" />
        </button>
      </div>
      <div className="flex shrink-0 justify-center gap-1.5 pb-5" onClick={(event) => event.stopPropagation()}>
        {images.slice(0, 12).map((thumb, i) => (
          <button
            key={thumb.path}
            type="button"
            onClick={() => setIndex(i)}
            className={cn("h-10 w-14 overflow-hidden rounded-md ring-1 transition", i === index ? "opacity-100 ring-white/80" : "opacity-45 ring-white/10 hover:opacity-80")}
          >
            <img src={thumb.src} alt="" className="size-full object-cover object-top" />
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}

/** Images waiting in the composer before they are sent. */
export function ComposerAttachments({ images }: { images: MediaImage[] }) {
  return (
    <div className="flex gap-2 px-3 pt-3">
      {images.map((image) => (
        <div key={image.path} className={cn(frame, "group relative size-14 shrink-0")}>
          <img src={image.src} alt={fileName(image.path)} className="size-full object-cover object-top" />
          <button type="button" aria-label="Remove" className="absolute top-1 right-1 grid size-4 place-items-center rounded-full bg-black/60 opacity-80 text-white">
            <IconX className="size-2.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function AttachButton() {
  return (
    <button type="button" aria-label="Attach" title="Attach files (or paste, or drop)" className="grid size-7 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
      <IconPaperclip className="size-4" />
    </button>
  );
}
