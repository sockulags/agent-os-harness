// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PairPage } from "./PairPage";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const origin = "https://pc.ts.net:47817";
const code = "ab".repeat(16);

// QR modules for the test computer's pairing URL, decoded by jsQR.
const rows = `111111101100101000010101101111111
100000101011001001001001101000001
101110100110111110110001001011101
101110101010111101010010101011101
101110100001011111010100101011101
100000100110111010010100001000001
111111101010101010101010101111111
000000001100000101111000000000000
101101110110101001011100101001011
111100000110100010010101001101101
100011100111011010000101001111011
010101010101110010001010100101000
101001101111000001000010110111000
011100011000001111010100100101010
111000110000011001111100101000100
000100000110010100000100111101100
101011111111110000000111111011100
110111011000011100000011101011011
001100101001110110100100100110110
110110011100011001100010100010000
110000100110011011110101000001110
111001000000010011111101001000101
000011101110010000101011001100011
010111001010000110100001010011011
100010101011001101101010111110011
000000001010000111111011100011000
111111101011010011010111101010000
100000101000101100110100100011110
101110100110000000111111111110101
101110101111001101001011100100001
101110101101100111001110101100000
100000100111110001101001101110001
111111101001000001111111000010100`.split("\n");
const size = (rows.length + 8) * 6;
function frame() {
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (rows[Math.floor(y / 6) - 4]?.[Math.floor(x / 6) - 4] === "1") {
        const offset = (y * size + x) * 4;
        data.fill(0, offset, offset + 3);
      }
    }
  }
  return { data };
}

function setup(getUserMedia: () => Promise<unknown>, address = origin) {
  vi.stubGlobal("location", { origin: address });
  vi.stubGlobal("navigator", { ...navigator, mediaDevices: { getUserMedia } });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4);
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(size);
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(size);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(), getImageData: frame,
  } as unknown as CanvasRenderingContext2D);
  const pair = vi.fn(async () => {});
  const done = vi.fn();
  render(<PairPage code={null} tab={false} pair={pair} onPaired={done} />);
  fireEvent.click(screen.getByText("Scan QR code"));
  return { pair, done };
}

function camera() {
  const stop = vi.fn();
  return { stop, getTracks: () => [{ stop }], getVideoTracks: () => [] };
}

it("reads a QR frame without a launch code, stops the camera and waits for confirmation", async () => {
  const stream = camera();
  const { pair, done } = setup(async () => stream);
  const connect = await screen.findByText("Connect");
  expect(stream.stop).toHaveBeenCalledOnce();
  expect(pair).not.toHaveBeenCalled();
  fireEvent.click(connect);
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(pair).toHaveBeenCalledWith(code);
});

it("rejects a QR from another port", async () => {
  const stream = camera();
  const { pair } = setup(async () => stream, "https://pc.ts.net:47818");
  expect((await screen.findByRole("alert")).textContent).toContain("this computer");
  expect(pair).not.toHaveBeenCalled();
  expect(stream.stop).toHaveBeenCalledOnce();
});

it("can return after camera access is denied", async () => {
  setup(async () => { throw new Error("Denied"); });
  fireEvent.click(await screen.findByText("Back"));
  screen.getByText("Scan QR code");
});

it("releases a camera granted after cancellation", async () => {
  const stream = camera();
  let grant!: (stream: unknown) => void;
  setup(() => new Promise(resolve => { grant = resolve; }));
  fireEvent.click(screen.getByText("Cancel"));
  grant(stream);
  await waitFor(() => expect(stream.stop).toHaveBeenCalledOnce());
});
