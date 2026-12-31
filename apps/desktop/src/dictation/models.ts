import type { DictationLanguage } from "@/contracts/DictationLanguage";

// The only network requests made by the recognizer. Keep the same revision in
// build-tinyasr.sh and the desktop connect-src policy. No input goes into a URL.
const base = "https://raw.githubusercontent.com/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/models/";
const models = {
  sv: ["nl-sv-no-da-is-af.tzf.gz", "f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234"],
  en: ["en-ru-uk.tzf.gz", "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53"],
  vad: ["silero_vad.onnx.gz", "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13"],
} as const;

async function verified(response: Response | undefined, expected: string) {
  if (!response?.ok) return;
  const bytes = await response.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  if (Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("") === expected) return bytes;
}

export async function model(key: DictationLanguage | "vad") {
  const [name, expected] = models[key];
  const url = base + name;
  const cache = await globalThis.caches?.open("squad-tinyasr").catch(() => undefined);
  const cached = await cache?.match(url).catch(() => undefined);
  let bytes = await verified(cached, expected).catch(() => undefined);
  if (!bytes) {
    const response = await fetch(url, {
      credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(120_000),
    });
    bytes = await verified(response, expected);
    if (!bytes) throw new Error("The speech model download could not be verified.");
    await cache?.put(url, new Response(bytes)).catch(() => undefined);
  }
  const raw = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(raw).arrayBuffer());
}
