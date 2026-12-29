import { css } from "./color";
import { borderCss, duotone, fillNode, readFill, readLine, shadowCss, type Where } from "./fill";
import { node, px, short, type Css, type Node } from "./html";
import { customPaths } from "./path";
import { flipped, placeCss, type Place } from "./place";
import { adjust, PRESETS, rounding } from "./presets";
import { all, kid, kids, num, text } from "./xml";

const share = (node: Element | null, name: string) => (num(node, name) ?? 0) / 100000;

/** A picture that fills its element, with the edges that were cut away outside of it. */
export function pictureIn(fill: Element, src: string, alt: string, w: number, h: number): { image: Node; cut: boolean } {
  const cutting = kid(fill, "srcRect");
  const stretch = kid(fill, "stretch", "fillRect");
  let [l, t, r, b] = ["l", "t", "r", "b"].map((side) => Math.min(0.99, share(cutting, side))) as [number, number, number, number];
  // The room around a picture that is smaller than its shape works as cutting less than nothing.
  if (!cutting?.attributes.length && stretch && !kid(fill, "tile")) {
    const [x, y, z, v] = ["l", "t", "r", "b"].map((side) => share(stretch, side)) as [number, number, number, number];
    const [kw, kh] = [1 - x - z, 1 - y - v];
    if (kw > 0.01 && kh > 0.01) [l, t, r, b] = [-x / kw, -y / kh, -z / kw, -v / kh];
  }
  const image = node("img", { attrs: { src, alt } });
  const blip = kid(fill, "blip");
  const alpha = num(kid(blip, "alphaModFix"), "amt");
  if (alpha !== null && alpha < 100000) image.style.opacity = short(alpha / 100000, 2);
  const filters: string[] = [];
  if (kid(blip, "grayscl")) filters.push("grayscale(1)");
  const light = kid(blip, "lum");
  if (num(light, "bright")) filters.push(`brightness(${short(1 + share(light, "bright"), 2)})`);
  if (num(light, "contrast")) filters.push(`contrast(${short(1 + share(light, "contrast"), 2)})`);
  if (filters.length) image.style.filter = filters.join(" ");
  const cut = [l, t, r, b].some((one) => Math.abs(one) > 0.0005) && l + r < 0.99 && t + b < 0.99;
  if (cut) {
    const [kw, kh] = [w / (1 - l - r), h / (1 - t - b)];
    Object.assign(image.style, { left: px(-l * kw), top: px(-t * kh), width: px(kw), height: px(kh) });
  } else Object.assign(image.style, { left: "0", top: "0", width: "100%", height: "100%" });
  return { image, cut };
}

export function readPicture(pic: Element, place: Place, where: Where, alt: string): Node {
  const own = kid(pic, "spPr");
  const style = kid(pic, "style");
  const fill = kids(pic, "blipFill")[0];
  const blip = kid(fill, "blip");
  const src = where.media.use(where.part, blip, { duo: duotone(blip, where) });
  if (!fill || !src) return gone(place, alt || "Picture");
  const properties = kid(pic, "nvPicPr", "nvPr");
  const [film, sound] = [kid(properties, "videoFile"), kid(properties, "audioFile")];
  const played = film || sound ? where.media.play(where.part, properties!) : null;
  if (film && !played) where.missed.add("Film, of which the still picture came along");
  if (sound && !played) where.missed.add("Sound");
  if (sound && played) return node("audio", { attrs: { src: played, controls: "" }, style: placeCss({ ...place, turn: 0, w: Math.max(place.w, 240), h: Math.max(place.h, 56) }) });
  if (kid(blip, "clrChange")) where.missed.add("A color made see-through in a picture");
  const { image, cut } = pictureIn(fill, src, alt, place.w, place.h);
  if (film && played) {
    const { style } = image;
    const id = text(kid(pic, "nvPicPr", "cNvPr"), "id");
    const silent = all(where.part.root, "cMediaNode").some((one) => text(one, "mute") === "1" && all(one, "spTgt").some((target) => text(target, "spid") === id));
    Object.assign(image, { tag: "video", attrs: { src: played, poster: src, controls: "", ...silent ? {} : { "data-sound": "" }, ...alt ? { "aria-label": alt } : {} }, style: { ...style, "object-fit": "fill" } });
  }
  const geometry = kid(own, "prstGeom");
  const name = text(geometry, "prst") ?? "rect";
  const shape: Css = {};
  const round = rounding(name, place.w, place.h, adjust(geometry));
  const drawn = kid(own, "custGeom") ? customPaths(kid(own, "custGeom")!, place.w, place.h, where.scale)
    : !round && PRESETS[name] ? PRESETS[name](place.w, place.h, adjust(geometry), Math.min(place.w, place.h)) : null;
  if (round) shape["border-radius"] = round;
  else if (drawn?.paths[0]) shape["clip-path"] = `path("${drawn.paths.filter(({ filled }) => filled).map(({ d }) => d).join(" ")}")`;
  const line = readLine(kid(own, "ln"), style, where);
  const shadow = shadowCss(own, style, where, !drawn);
  const behind = readFill(fillNode(own), where);
  const position = placeCss(place);
  const flip = flipped(place);
  if (!cut) {
    const { left: _left, top: _top, width: _width, height: _height, ...rest } = image.style;
    if (flip) position.transform = `${position.transform ?? ""} ${flip}`.trim();
    image.style = { ...position, ...shape, ...rest, ...shadow };
    // The outline goes around a picture and takes nothing of it.
    if (line && !drawn) image.style.outline = borderCss(line);
    if (line && !drawn) image.style["outline-offset"] = px(-line.width / 2);
    if (behind?.kind === "color") image.style["background-color"] = css(behind.color);
    return image;
  }
  if (flip) position.transform = `${position.transform ?? ""} ${flip}`.trim();
  const box = node("div", { cls: ["crop"], style: { ...position, ...shape, ...shadow }, kids: [image] });
  if (line && !drawn) Object.assign(box.style, { outline: borderCss(line), "outline-offset": px(-line.width / 2) });
  return box;
}
/** A plain box in the place of something that did not come along. */
export function gone(place: Place, what: string): Node {
  return node("p", { cls: ["missing"], style: placeCss({ ...place, turn: 0, w: Math.max(place.w, 40), h: Math.max(place.h, 24) }), kids: [/[\\/]|.{60}/.test(what) ? "Picture" : what] });
}
