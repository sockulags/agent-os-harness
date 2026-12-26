import {
  IconChevronLeft,
  IconChevronRight,
  IconCopy,
  IconFileText,
  IconFolder,
  IconFolderOpen,
  IconMovie, IconPhoto,
  IconPaperclip,
  IconPlus,
  IconPlayerPlayFilled,
  IconX,
} from "@tabler/icons-react";
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Annotate } from "./annotate";
import { ZoomPan } from "./zoom-pan";

import type { FileDiff } from "../contracts/FileDiff";
import type { MediaFile } from "../contracts/MediaFile";
import type { MediaGroup } from "../contracts/MediaGroup";
import { CodeBlock } from "@/components/markdown";
import { touch } from "@/lib/touch";
import { cn } from "@/lib/utils";
import { FileViewer, previewKind } from "./file-viewer";
import { useViewer } from "./viewer-context";
import { FloatingWindow } from "./floating-window";

/** What media needs from the core: a URL the webview loads, and the system's own apps. */
export interface MediaActions {
  src(path: string): string;
  open(path: string): void;
  reveal(path: string): void;
  /** Thumbnails in a row before "+N" (`media.thumbnails`). */
  thumbnails: number;
  tableRows: number;
  previewHtml(thread: string, path: string): Promise<string>;
}

const NONE: MediaActions = { src: (path) => path, open: () => undefined, reveal: () => undefined, thumbnails: 4, tableRows: 5000, previewHtml: async () => { throw new Error("No thread open"); } };

export const MediaContext = createContext<MediaActions>(NONE);

function useMedia() {
  return useContext(MediaContext);
}

export function fileName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** 2048 reads as 2 KB. */
export function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, "")} MB`;
}

/** A hairline frame, so thumbnails read as one family with the code blocks. */
const frame = "overflow-hidden rounded-xl bg-muted ring-1 ring-black/[0.07] dark:ring-white/[0.08]";

const visual = (file: MediaFile) => file.kind !== "file";

function PlayMark({ small = false }: { small?: boolean }) {
  return (
    <span className="pointer-events-none absolute inset-0 grid place-items-center">
      <span className={cn("grid place-items-center rounded-full bg-black/55 text-white backdrop-blur", small ? "size-6" : "size-9")}>
        <IconPlayerPlayFilled className={small ? "size-3" : "size-4"} />
      </span>
    </span>
  );
}

/** A still of an image or the first frame of a video. */
function Still({ file, className }: { file: MediaFile; className?: string }) {
  const { src } = useMedia();
  if (file.kind === "video") return <video src={src(file.path)} preload="metadata" muted className={className} aria-label={fileName(file.path)} />;
  return <img src={src(file.path)} alt={fileName(file.path)} loading="lazy" className={className} />;
}

/** The room a picture will take, known before it has loaded so the text around it stays still. */
function room({ shape }: MediaFile, wide: number, high: number): CSSProperties | undefined {
  if (!shape) return undefined;
  const [width, height] = shape;
  return { width: `min(${width}px, ${wide}rem, ${(high * width / height).toFixed(2)}rem)`, aspectRatio: `${width} / ${height}` };
}

/** One image on its own: larger, never above its own size. */
function Single({ file, compact, onOpen }: { file: MediaFile; compact?: boolean; onOpen(): void }) {
  const known = compact ? room(file, 100, 10) : room(file, 40, 26);
  return (
    <button type="button" title={file.path} onClick={onOpen} style={known} className={cn(frame, "relative block w-fit max-w-full cursor-zoom-in transition hover:ring-primary/50")}>
      <Still file={file} className={cn("block", known ? "size-full" : ["h-auto w-auto max-w-full", compact ? "max-h-40" : "max-h-80 max-w-md"])} />
      {file.kind === "video" && <PlayMark />}
    </button>
  );
}

/** Several images: the first few as thumbnails, then a count of the rest. */
function Strip({ files, total, shown, compact, onOpen }: { files: MediaFile[]; total: number; shown: number; compact?: boolean; onOpen(index: number): void }) {
  const first = files.slice(0, shown);
  const rest = total - first.length;
  const tile = compact ? "h-16 w-24" : "aspect-[16/10] w-40";
  return (
    <div className="flex flex-wrap gap-2">
      {first.map((file, index) => (
        <button key={file.path} type="button" title={file.path} onClick={() => onOpen(index)} className={cn(frame, "group relative shrink-0 cursor-zoom-in transition hover:ring-primary/50", compact && "rounded-md", tile)}>
          <Still file={file} className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]" />
          {file.kind === "video" && <PlayMark small />}
        </button>
      ))}
      {rest > 0 && (
        <button type="button" onClick={() => onOpen(first.length)} className={cn(frame, "grid shrink-0 place-items-center text-sm text-muted-foreground hover:text-foreground", compact ? "h-16 w-12" : "aspect-[16/10] w-16")}>
          +{rest}
        </button>
      )}
    </div>
  );
}

/** Preview supported files in place and pass the rest to the system. */
/** With `plain`, a line in a list instead of a chip of its own. */
export function FileRow({ file, plain }: { file: MediaFile; plain?: boolean }) {
  const media = useMedia();
  const kind = previewKind(file.path);
  const openViewer = useViewer();
  const [viewing, setViewing] = useState(false);
  const Icon = file.kind === "video" ? IconMovie : file.kind === "image" ? IconPhoto : IconFileText;
  return (
    <>
      <button
        type="button"
        title={plain ? `${file.path} · ${size(file.bytes)}` : file.path}
        onClick={() => visual(file)
          ? openViewer(fileName(file.path), { type: "gallery", files: [file], start: 0, total: 1 }, () => setViewing(true))
          : kind
          ? openViewer(fileName(file.path), { type: "file", path: file.path }, () => setViewing(true))
          : media.open(file.path)}
        className={cn("flex max-w-full items-center text-left transition-colors", plain ? "min-h-6 w-full gap-2 pointer-coarse:min-h-10 hover:text-primary" : "w-fit gap-2.5 rounded-xl px-3 py-2 ring-1 ring-black/[0.07] hover:bg-muted dark:ring-white/[0.08]")}
      >
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate text-sm">{fileName(file.path)}</span>
        {!plain && <span className="shrink-0 text-xs text-muted-foreground">{size(file.bytes)}</span>}
      </button>
      {viewing && visual(file) && <Viewer files={[file]} total={1} start={0} onClose={() => setViewing(false)} />}
      {viewing && kind && (
        <FileViewer path={file.path} name={fileName(file.path)} kind={kind} media={media} onClose={() => setViewing(false)} />
      )}
    </>
  );
}

/** Spec 68: one group of media under a message, and the viewer it opens. */
function Group({ group, compact, tiles }: { group: MediaGroup; compact?: boolean; tiles?: boolean }) {
  const { thumbnails } = useMedia();
  const [open, setOpen] = useState<number | null>(null);
  const pictures = group.files.filter(visual);
  const files = group.files.filter((file) => !visual(file));
  // A folder counts every image it holds; loose files count what was named.
  const total = group.folder ? group.total : pictures.length;
  const openViewer = useViewer();
  const openPicture = (start: number) => openViewer(fileName(pictures[start]!.path),
    { type: "gallery", files: pictures, start, total }, () => setOpen(start));
  return (
    <div className="flex flex-col gap-1.5" data-kind="media">
      {group.folder && pictures.length > 1 && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground" title={group.folder}>
          <IconFolder className="size-3.5 shrink-0" />
          <span className="truncate font-mono">{group.folder}</span>
          <span className="shrink-0 text-muted-foreground/70">· {total} images</span>
        </div>
      )}
      {!tiles && pictures.length === 1 && total === 1 && <Single file={pictures[0]!} compact={compact} onOpen={() => openPicture(0)} />}
      {(tiles || pictures.length > 1 || total > pictures.length) && pictures.length > 0 && (
        <Strip files={pictures} total={total} shown={thumbnails} compact={compact} onOpen={openPicture} />
      )}
      {files.length > 0 && (
        <div className={cn("flex flex-wrap gap-2", compact && "justify-end")}>
          {files.map((file) => (
            <FileRow key={file.path} file={file} />
          ))}
        </div>
      )}
      {open !== null && <Viewer files={pictures} total={total} start={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** `tiles` gives a lone picture the same fixed place as several. */
export function MediaGroups({ groups, compact, tiles }: { groups: MediaGroup[]; compact?: boolean; tiles?: boolean }) {
  if (groups.length === 0) return null;
  return (
    <div className={cn("flex flex-col gap-3", compact && "items-end")}>
      {groups.map((group, index) => (
        <Group key={group.folder ?? index} group={group} compact={compact} tiles={tiles} />
      ))}
    </div>
  );
}

/** The viewer: one image in a movable window, arrows to page, Esc to close. */
export function Viewer({ files, total, start, onClose }: { files: MediaFile[]; total: number; start: number; onClose(): void }) {
  const { src, reveal } = useMedia();
  const [index, setIndex] = useState(Math.min(start, files.length - 1));
  const [copied, setCopied] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  const file = files[index];
  const last = files.length - 1;
  const page = (event: KeyboardEvent) => {
    if (event.key === "ArrowRight") setIndex((at) => Math.min(last, at + 1));
    if (event.key === "ArrowLeft") setIndex((at) => Math.max(0, at - 1));
  };
  useEffect(() => {
    strip.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView?.({ block: "nearest", inline: "center" });
  }, [index]);
  if (!file) return null;
  const control = "grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30";
  return (
    <FloatingWindow
      label="Image viewer"
      onClose={onClose}
      onKey={page}
      title={<><span title={file.path}>{fileName(file.path)}</span> {total > 1 && <span className="ml-2 text-xs text-muted-foreground">{index + 1} / {total}</span>}</>}
      actions={<>
        {file.kind === "image" && <Annotate src={src(file.path)} name={fileName(file.path)} onClose={onClose} />}
        {!touch() && <button type="button" onClick={() => reveal(file.path)}><IconFolderOpen className="size-4" /> <span className="max-sm:sr-only">Show in folder</span></button>}
        <button type="button" onClick={() => void navigator.clipboard?.writeText(file.path).then(() => setCopied(true))} onMouseLeave={() => setCopied(false)}>
          <IconCopy className="size-4" /> <span className="max-sm:sr-only">{copied ? "Copied" : "Copy path"}</span>
        </button>
      </>}
      bodyClassName="flex flex-col"
    >
      <div className="flex min-h-0 flex-1 items-center gap-2 p-3">
        {last > 0 && <button type="button" className={control} aria-label="Previous" disabled={index === 0} onClick={() => setIndex(index - 1)}>
          <IconChevronLeft className="size-5" />
        </button>}
        <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center self-stretch">
          {file.kind === "video" ? (
            <video key={file.path} src={src(file.path)} controls autoPlay className="max-h-full max-w-full rounded-lg" />
          ) : (
            <ZoomPan key={file.path}>
              <img src={src(file.path)} alt={fileName(file.path)} className="max-h-full max-w-full rounded-lg ring-1 ring-border" />
            </ZoomPan>
          )}
        </div>
        {last > 0 && <button type="button" className={control} aria-label="Next" disabled={index === last} onClick={() => setIndex(index + 1)}>
          <IconChevronRight className="size-5" />
        </button>}
      </div>
      {files.length > 1 && (
        <div ref={strip} className="flex shrink-0 justify-center-safe gap-1.5 overflow-x-auto px-3 pb-3">
          {files.map((thumb, at) => (
            <button
              key={thumb.path}
              type="button"
              data-index={at}
              aria-label={fileName(thumb.path)}
              onClick={() => setIndex(at)}
              className={cn("relative h-10 w-14 shrink-0 overflow-hidden rounded-md ring-1 transition", at === index ? "opacity-100 ring-foreground/70" : "opacity-45 ring-border hover:opacity-80")}
            >
              <Still file={thumb} className="size-full object-cover object-top" />
            </button>
          ))}
        </div>
      )}
    </FloatingWindow>
  );
}

/** A change the agent made: one quiet line with the file and its counts that opens to the diff. */
export function DiffRows({ diffs }: { diffs: FileDiff[] }) {
  if (diffs.length === 0) return null;
  return (
    <div className="flex flex-col gap-0.5" data-kind="diffs">
      {diffs.map((change) => (
        <details key={change.path} className="group/diff">
          <summary className="flex w-fit max-w-full cursor-pointer list-none items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-xs text-muted-foreground transition-colors select-none hover:bg-muted hover:text-foreground [&::-webkit-details-marker]:hidden">
            <IconChevronRight className="size-3 shrink-0 transition-transform group-open/diff:rotate-90" aria-hidden />
            <span className="truncate font-mono text-foreground/80">{change.path}</span>
            {change.added > 0 && <span className="shrink-0 text-emerald-700 dark:text-emerald-400">+{change.added}</span>}
            {change.removed > 0 && <span className="shrink-0 text-red-700 dark:text-red-400">−{change.removed}</span>}
          </summary>
          <div className="mt-1.5">
            <CodeBlock language="diff" file={change.path} code={change.patch} />
          </div>
        </details>
      ))}
    </div>
  );
}

/** A file waiting in the composer: saved already, sent with the next message. */
export interface Pending {
  file: MediaFile;
  /** A URL for the thumbnail while the message is written. */
  preview: string;
}

/** The composer's waiting files, with a way to take each back. */
export function PendingFiles({ pending, onRemove }: { pending: Pending[]; onRemove(path: string): void }) {
  if (pending.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2 px-3 pt-3" aria-label="Attached files">
      {pending.map(({ file, preview }) =>
        file.kind === "image" ? (
          <div key={file.path} className={cn(frame, "relative size-14 shrink-0")} title={fileName(file.path)}>
            <img src={preview} alt={fileName(file.path)} className="size-full object-cover object-top" />
            <RemoveButton name={fileName(file.path)} onClick={() => onRemove(file.path)} />
          </div>
        ) : (
          <div key={file.path} className="relative flex h-14 max-w-56 items-center gap-2 rounded-xl px-3 pr-7 ring-1 ring-black/[0.07] dark:ring-white/[0.08]" title={file.path}>
            {file.kind === "video" ? <IconMovie className="size-4 shrink-0 text-muted-foreground" /> : <IconFileText className="size-4 shrink-0 text-muted-foreground" />}
            <span className="min-w-0">
              <span className="block truncate text-xs">{fileName(file.path)}</span>
              <span className="block text-xs text-muted-foreground">{size(file.bytes)}</span>
            </span>
            <RemoveButton name={fileName(file.path)} onClick={() => onRemove(file.path)} />
          </div>
        ),
      )}
    </div>
  );
}

function RemoveButton({ name, onClick }: { name: string; onClick(): void }) {
  return (
    <button type="button" aria-label={`Remove ${name}`} onClick={onClick} className="absolute top-1 right-1 grid size-4 place-items-center rounded-full bg-black/60 text-white opacity-80 hover:opacity-100">
      <IconX className="size-2.5" />
    </button>
  );
}

/** The paperclip: picks files to attach. */
export function AttachButton({ onFiles, disabled, label = "Attach files", adds }: { /** In a list's heading, where every other thing is added with a plus. */ adds?: boolean; onFiles(files: File[]): void; disabled?: boolean; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label === "Attach files" ? "Attach files (or paste, or drop them here)" : label}
        disabled={disabled}
        onClick={() => input.current?.click()}
        className={cn(adds ? "size-6 rounded-md" : "size-7 rounded-full", "grid pointer-coarse:size-10 place-items-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40")}
      >
        {adds ? <IconPlus className="size-3.5" /> : <IconPaperclip className="size-4" />}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-testid="attach-input"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

/** Wraps the composer: files dropped on it are attached, with a ring while they hover. */
export function DropZone({ onFiles, children, className }: { onFiles(files: File[]): void; children: ReactNode; className?: string }) {
  const [over, setOver] = useState(false);
  const hasFiles = (event: React.DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
  return (
    <div
      className={cn(className, over && "ring-2 ring-primary/60")}
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setOver(false);
        const files = Array.from(event.dataTransfer.files);
        if (files.length) onFiles(files);
      }}
    >
      {children}
    </div>
  );
}
