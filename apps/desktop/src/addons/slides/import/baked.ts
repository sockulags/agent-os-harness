import { css, type Color } from "./color";
import { short } from "./html";

/** Width and height as a picture itself states them. */
export function sizeOf(bytes: Uint8Array): [number, number] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 30) return null;
  if (bytes[0] === 0x89) return [view.getUint32(16), view.getUint32(20)];
  if (bytes[0] === 0x47) return [view.getUint16(6, true), view.getUint16(8, true)];
  if (bytes[0] !== 0xff) return null;
  for (let at = 2; at + 9 < bytes.length;) {
    if (bytes[at] !== 0xff) { at++; continue; }
    const mark = bytes[at + 1]!;
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return [view.getUint16(at + 7), view.getUint16(at + 5)];
    at += mark === 0xff ? 1 : mark >= 0xd0 && mark <= 0xd9 || mark === 1 ? 2 : 2 + view.getUint16(at + 2);
  }
  return null;
}

export interface Treatment {
  /** From dark to light, the two colors that take the place of its own. */
  duo?: [Color, Color];
  /** Repeats over a box of this size, with each copy this many times its own size. */
  tile?: { w: number; h: number; kx: number; ky: number; x: number; y: number };
}

/** A new picture around another one, for what a page cannot do with a file: repeat it or give it other colors. */
export function bake(bytes: Uint8Array, kind: string, { duo, tile }: Treatment): Uint8Array<ArrayBuffer> | null {
  const size = sizeOf(bytes);
  if (!size?.[0] || !size[1]) return null;
  const [iw, ih] = size;
  const address = `data:image/${kind === "jpg" ? "jpeg" : kind};base64,${toBase64(bytes)}`;
  const [w, h] = tile ? [tile.w, tile.h] : size;
  const values = duo && [0, 1, 2].map((at) => duo.map((one) => short(Math.max(0, Math.min(255, one.rgb[at]!)) / 255, 3)).join(" "));
  const filter = values ? `<filter id="colors" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncR type="table" tableValues="${values[0]}"/><feFuncG type="table" tableValues="${values[1]}"/><feFuncB type="table" tableValues="${values[2]}"/></feComponentTransfer></filter>` : "";
  const use = duo ? ' filter="url(#colors)"' : "";
  const [tw, th] = tile ? [Math.max(1, iw * tile.kx), Math.max(1, ih * tile.ky)] : size;
  const image = `<image href="${address}" width="${short(tw, 2)}" height="${short(th, 2)}" preserveAspectRatio="none"${tile ? "" : use}/>`;
  const inner = tile ? `<defs>${filter}<pattern id="tile" patternUnits="userSpaceOnUse" x="${short(tile.x)}" y="${short(tile.y)}" width="${short(tw, 2)}" height="${short(th, 2)}">${image}</pattern></defs><rect width="100%" height="100%" fill="url(#tile)"${use}/>` : `${filter && `<defs>${filter}</defs>`}${image}`;
  return new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="${short(w)}" height="${short(h)}" viewBox="0 0 ${short(w)} ${short(h)}" preserveAspectRatio="none">${inner}</svg>\n`);
}

export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 32_768) text += String.fromCharCode(...bytes.subarray(at, at + 32_768));
  return btoa(text);
}

export const treatmentKey = ({ duo, tile }: Treatment) => JSON.stringify([duo?.map(css), duo?.map(({ rgb }) => rgb), tile]);
