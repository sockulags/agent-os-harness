// Only one mode should receive the user's voice at a time.
let taken = false;
export async function openMicrophone(onSound: (pcm: ArrayBuffer) => void, onLost: () => void, packetSize = 1600) {
  if (taken) throw new Error("Another part of Squad is listening. Stop it before using the microphone here.");
  taken = true;
  try {
    const close = await capture(onSound, onLost, packetSize);
    return () => { taken = false; close(); };
  } catch (failure) {
    taken = false;
    throw failure;
  }
}

/** The browser converts to 16 kHz and removes echo and noise before sending samples. */
async function capture(onSound: (pcm: ArrayBuffer) => void, onLost: () => void, packetSize: number) {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (failure) {
    const name = failure instanceof DOMException ? failure.name : "";
    if (name === "NotAllowedError") throw new Error("Squad may not use the microphone. Allow it in Windows under Privacy, then try again.", { cause: failure });
    if (name === "NotFoundError") throw new Error("No microphone was found.", { cause: failure });
    throw failure;
  }
  const stop = () => { for (const track of stream.getTracks()) track.stop(); };
  let context: AudioContext | undefined;
  try {
    context = new AudioContext({ sampleRate: 16_000 });
    await context.audioWorklet.addModule("/listen-worklet.js");
    const node = new AudioWorkletNode(context, "listen", { numberOfOutputs: 0, processorOptions: { packetSize } });
    node.port.onmessage = (event: MessageEvent<ArrayBuffer>) => onSound(event.data);
    context.createMediaStreamSource(stream).connect(node);
    await context.resume();
    for (const track of stream.getTracks()) track.onended = onLost;
    const open = context;
    return () => {
      node.port.onmessage = null;
      stop();
      void open.close();
    };
  } catch (failure) {
    stop();
    void context?.close();
    throw failure;
  }
}
