import type { Region, Size } from "./model";

// A native window can include its title bar, a shadow or scaled client pixels.
// Locate the preview in the actual frame instead of guessing the DPI or window chrome.
export const band = "linear-gradient(to right,#f410cb 25%,#18ea68 25% 50%,#2452fb 50% 75%,#fed512 75%)";
const colors = [[244,16,203],[24,234,104],[36,82,251],[254,213,18]] as const;

export function locate({ data, width, height }: ImageData, size: Size): Region | undefined {
  const match = (offset: number, i: number) => {
    const [r,g,b] = colors[i]!;
    return Math.abs(data[offset]! - r) + Math.abs(data[offset+1]! - g) + Math.abs(data[offset+2]! - b) < 110;
  };
  const bands: { left: number; right: number; top: number; bottom: number }[] = [];
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width - 32; x += 3) {
      if (!match((row+x)*4, 0)) continue;
      let start = x;
      while (start && match((row+start-1)*4, 0)) start--;
      while (x < width && match((row+x)*4, 0)) x++;
      const part = x - start;
      if (part < 8 || start + 3.5 * part >= width) continue;
      if (![1,2,3].every(i => match((row+start+Math.floor((i+0.5)*part))*4, i))) continue;
      let end = start + Math.floor(part * 3.5);
      while (end < width && match((row+end)*4, 3)) end++;
      if (Math.abs(end - start - part * 4) > 16) continue;
      const previous = bands.at(-1);
      if (previous && previous.bottom === y && Math.abs(previous.left-start) <= 2 && Math.abs(previous.right-end) <= 2) {
        previous.bottom++;
        previous.left = Math.max(start, previous.left);
        previous.right = Math.min(end, previous.right);
      } else bands.push({ left:start, right:end, top:y, bottom:y+1 });
      x = end;
    }
  }
  const [a,b,extra] = bands.filter(mark => mark.bottom - mark.top >= 3);
  if (!a || !b || extra
    || Math.abs(a.left-b.left) > 2 || Math.abs(a.right-b.right) > 2) return;
  const w = a.right-a.left, h = b.top-a.bottom;
  if (h < 24 || Math.abs(h - w * size.height / size.width) > Math.max(6, h * 0.045)) return;
  return { x: Math.max(a.left, b.left)+1, y: a.bottom+1,
    width: Math.min(a.right, b.right)-Math.max(a.left, b.left)-2, height: h-2 };
}

export function canvas(width: number, height: number) {
  const el = document.createElement("canvas");
  el.width = width;
  el.height = height;
  const ctx = el.getContext("2d", {willReadFrequently:true});
  if (!ctx) throw Error("Image capture is unavailable.");
  return ctx;
}

export async function windowStream(signal: AbortSignal) {
  if (!navigator.mediaDevices?.getDisplayMedia) throw Error("Window capture is unavailable in this webview.");
  // A hint cannot enforce a window-only choice. Reject the stream before reading a frame.
  const stream = await navigator.mediaDevices.getDisplayMedia({video:{displaySurface:"window", frameRate:15},audio:false});
  const stop = () => stream.getTracks().forEach(track => track.stop());
  const track = stream.getVideoTracks()[0];
  if (!track || track.getSettings().displaySurface !== "window" || signal.aborted) {
    stop();
    throw Error("Choose one application window. Screens and browser tabs cannot be used.");
  }
  signal.addEventListener("abort", stop, {once:true});
  const video = document.createElement("video");
  video.srcObject = stream;
  video.muted = true;
  try {
    await video.play();
    // The first shared frame can still show the system picker fading out.
    // Wait for the transition to finish before looking for the preview edges.
    await new Promise(resolve => window.setTimeout(resolve, 350));
    if (signal.aborted || track.readyState !== "live") throw Error("The selected window closed.");
    return { video, stop, track };
  } catch (error) {
    stop();
    throw error;
  }
}

class MissingPreview extends Error {}

export function readFrame(video: HTMLVideoElement, area: Size | undefined, buffer?: CanvasRenderingContext2D) {
  const w = video.videoWidth, h = video.videoHeight;
  if (!w || !h || w*h > 20_000_000) throw Error("Window unavailable or too large to capture.");
  const ctx = buffer ?? canvas(w,h);
  if (ctx.canvas.width !== w || ctx.canvas.height !== h) throw Error("Window size changed. Capture again.");
  ctx.drawImage(video,0,0);
  if (!area) return ctx.canvas;
  const bounds = locate(ctx.getImageData(0,0,w,h), area);
  if (!bounds) throw new MissingPreview("Could not isolate the preview. Choose this Harness window and keep the preview fully visible.");
  const output = canvas(bounds.width, bounds.height);
  output.drawImage(ctx.canvas,-bounds.x,-bounds.y);
  return output.canvas;
}

// A picker fade can obscure the first frames. Only wait before capture starts.
// Every encoded frame must still pass the original full boundary check.
export async function firstFrame(feed: Awaited<ReturnType<typeof windowStream>>, area: Size | undefined,
  signal: AbortSignal, buffer?: CanvasRenderingContext2D) {
  for (let i = 0; ; i++) {
    if (signal.aborted || feed.track.readyState !== "live" || feed.track.muted) throw Error("Window unavailable.");
    try { return readFrame(feed.video,area,buffer); }
    catch (error) {
      if (!(error instanceof MissingPreview) || i === 9) throw error;
      await new Promise(resolve => window.setTimeout(resolve,100));
    }
  }
}

export async function capture(area: Size, signal: AbortSignal) {
  const feed = await windowStream(signal);
  try {
    return await firstFrame(feed,area,signal);
  } finally { feed.stop(); }
}

export function crop(image: HTMLCanvasElement, size: Size, region: Region) {
  const x = image.width / size.width, y = image.height / size.height;
  const output = canvas(Math.max(1,Math.round(region.width*x)), Math.max(1,Math.round(region.height*y)));
  output.drawImage(image, -Math.round(region.x*x), -Math.round(region.y*y));
  return output.canvas;
}

export async function imageFile(image: HTMLCanvasElement, name: string) {
  const blob = await new Promise<Blob | null>(resolve => image.toBlob(resolve, "image/png"));
  if (!blob) throw Error("Could not attach the selected image.");
  return new File([blob], name + ".png", {type:"image/png"});
}
