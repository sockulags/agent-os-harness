import { canvas, firstFrame, readFrame, windowStream } from "./capture";
import type { Size } from "./model";

export type Feed = Awaited<ReturnType<typeof windowStream>>;

// The encoder sees only the selected surface, never the source window around a preview.
// A changed frame, lost marker or closed target ends capture before the next write.
export async function record(source: Feed | undefined, area: Size, signal: AbortSignal,
  onReady: (stop: () => void) => void): Promise<Blob> {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported("video/webm"))
    throw Error("WebM recording is unavailable in this webview.");
  const feed = source ?? await windowStream(signal);
  const {video,track} = feed;
  let output: MediaStream | undefined;
  try {
    const bounds = source ? undefined : area;
    const first = await firstFrame(feed,bounds,signal);
    if (signal.aborted) throw Error("Recording cancelled.");
    const buffer = canvas(video.videoWidth,video.videoHeight);
    const frame = () => readFrame(video,bounds,buffer);
    const scale = Math.min(1,1440 / Math.max(first.width,first.height));
    const surface = canvas(2*Math.ceil(first.width*scale/2),2*Math.ceil(first.height*scale/2));
    const draw = (image: HTMLCanvasElement) => {
      if (Math.abs(image.width-first.width) > 2 || Math.abs(image.height-first.height) > 2)
        throw Error("Capture size changed. Record again.");
      surface.drawImage(image,0,0,surface.canvas.width,surface.canvas.height);
    };
    draw(first);
    output = surface.canvas.captureStream(12);
    const recorder = new MediaRecorder(output, {mimeType:"video/webm", videoBitsPerSecond:2_000_000});
    return await new Promise<Blob>((resolve,reject) => {
      const clips: Blob[] = [];
      let interval: number;
      let timeout: number;
      let ending = false;
      const stop = () => {
        if (ending) return;
        ending = true;
        clearInterval(interval);
        clearTimeout(timeout);
        signal.removeEventListener("abort",stop);
        track.removeEventListener("ended",stop);
        track.removeEventListener("mute",stop);
        if (recorder.state !== "inactive") recorder.stop();
      };
      recorder.ondataavailable = event => {
        if (event.data.size && !signal.aborted) clips.push(event.data);
      };
      recorder.onerror = () => { reject(Error("Recording failed.")); stop(); };
      recorder.onstop = () => {
        stop();
        if (signal.aborted || !clips.length) reject(Error("No clip was captured."));
        else resolve(new Blob(clips,{type:"video/webm"}));
      };
      recorder.start();
      draw(first);
      interval = window.setInterval(() => {
        if (ending || signal.aborted || track.muted || track.readyState !== "live") return stop();
        try { draw(frame()); }
        catch (error) { reject(error); stop(); }
      },100);
      timeout = window.setTimeout(stop,12000);
      track.addEventListener("ended",stop);
      track.addEventListener("mute",stop);
      signal.addEventListener("abort",stop);
      onReady(stop);
    });
  } finally {
    output?.getTracks().forEach(track => track.stop());
    if (!source) feed.stop();
  }
}
