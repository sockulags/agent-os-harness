import { visualTheme } from "./visual-theme";

// Keep untrusted drawings in image context, including when exported.
export function svgImage(source: string) {
  if (/<!DOCTYPE/i.test(source)) throw new Error("SVG documents with a doctype cannot be previewed.");
  const parser = new DOMParser();
  let doc = parser.parseFromString(source, "image/svg+xml");
  if (!doc.documentElement.namespaceURI && !doc.documentElement.hasAttribute("xmlns")) {
    doc.documentElement.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    doc = parser.parseFromString(new XMLSerializer().serializeToString(doc.documentElement), "image/svg+xml");
  }
  const root = doc.documentElement;
  if (!(root instanceof SVGSVGElement) || doc.querySelector("parsererror")) throw new Error("Invalid SVG markup.");
  const { variables, dark } = visualTheme();
  for (const [name, value] of Object.entries(variables)) root.style.setProperty(name, value);
  root.style.colorScheme = dark ? "dark" : "light";
  if (!root.hasAttribute("color") && !root.style.color) root.style.color = "var(--foreground, CanvasText)";
  if (!root.hasAttribute("fill") && !root.style.fill) root.setAttribute("fill", "currentColor");
  if (!root.hasAttribute("font-family") && !root.style.fontFamily) root.style.fontFamily = "var(--font-sans, system-ui)";
  return {
    svg: new XMLSerializer().serializeToString(root),
    title: root.querySelector("title")?.textContent?.trim() || "SVG illustration",
    description: root.querySelector("desc")?.textContent?.trim(),
  };
}

export function imageCanvas(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  const { width, height } = image;
  if (!width || !height) throw new Error("Image unavailable");
  const scale = Math.min(2, 4096 / Math.max(width, height));
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--background").trim();
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function savePng(image: HTMLImageElement) {
  const canvas = imageCanvas(image);
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = "illustration.png";
  link.click();
}
