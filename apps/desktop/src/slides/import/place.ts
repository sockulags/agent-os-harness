import type { Where } from "./fill";
import { px, short, type Css } from "./html";
import { flag, kid, num } from "./xml";

/** Where something stands on the slide, in pixels. */
export interface Place { x: number; y: number; w: number; h: number; turn: number; flipH: boolean; flipV: boolean }
/** Leads from the numbers in the file to those on the slide, through the groups around a shape. */
export type Frame = (place: Place) => Place;

export function readPlace(xfrm: Element | null): Place | null {
  const [off, ext] = [kid(xfrm, "off"), kid(xfrm, "ext")];
  if (!off || !ext) return null;
  return {
    x: num(off, "x") ?? 0, y: num(off, "y") ?? 0, w: Math.max(0, num(ext, "cx") ?? 0), h: Math.max(0, num(ext, "cy") ?? 0),
    turn: (num(xfrm, "rot") ?? 0) / 60000, flipH: flag(xfrm, "flipH") ?? false, flipV: flag(xfrm, "flipV") ?? false,
  };
}

export const slideFrame = (where: Where, left: number, top: number): Frame => (place) => ({
  ...place, x: place.x * where.scale + left, y: place.y * where.scale + top, w: place.w * where.scale, h: place.h * where.scale,
});

/** Places inside a group are counted from its corner. A group that is mirrored mirrors what is in it. */
export function groupFrame(group: Place, xfrm: Element | null): Frame {
  const inner = readPlace(xfrm);
  const [off, ext] = [kid(xfrm, "chOff"), kid(xfrm, "chExt")];
  const [ox, oy] = [num(off, "x") ?? inner?.x ?? 0, num(off, "y") ?? inner?.y ?? 0];
  const [kx, ky] = [group.w / (num(ext, "cx") || inner?.w || 1), group.h / (num(ext, "cy") || inner?.h || 1)];
  return (place) => {
    const cx = (place.x + place.w / 2 - ox) * kx;
    const cy = (place.y + place.h / 2 - oy) * ky;
    // A shape that lies on its side is stretched along the sides that it shows.
    const side = Math.abs(Math.round(place.turn / 90) % 2) === 1;
    const [w, h] = [place.w * (side ? ky : kx), place.h * (side ? kx : ky)];
    const mirrored = group.flipH !== group.flipV;
    return {
      x: (group.flipH ? group.w - cx : cx) - w / 2, y: (group.flipV ? group.h - cy : cy) - h / 2, w, h,
      turn: mirrored ? -place.turn : place.turn, flipH: place.flipH !== group.flipH, flipV: place.flipV !== group.flipV,
    };
  };
}

export function placeCss({ x, y, w, h, turn }: Place): Css {
  const css: Css = { left: px(x), top: px(y), width: px(w), height: px(h) };
  const angle = Number(short(((turn % 360) + 360) % 360));
  if (angle) css.transform = `rotate(${angle}deg)`;
  return css;
}

/** The mirroring of a shape, which comes before it is turned. */
export const flipped = ({ flipH, flipV }: Place) => flipH || flipV ? `scale(${flipH ? -1 : 1}, ${flipV ? -1 : 1})` : "";
