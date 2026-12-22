(() => {
  // Copy image: the page as the reader sees it, drawn into a PNG inside the sandbox. Every element
  // carries its computed style, so theme tokens, fonts and charts survive without the page's CSS.
  let font = "";
  const skip = new Set(["SCRIPT", "STYLE", "LINK", "META", "NOSCRIPT", "TEMPLATE", "IFRAME", "OBJECT", "EMBED"]);

  function styleOf(element, pseudo) {
    const style = getComputedStyle(element, pseudo);
    let text = "";
    for (let i = 0; i < style.length; i++) {
      const name = style[i];
      if (name === "zoom" || name === "content" || name.startsWith("transition") || name.startsWith("animation")) continue;
      text += name + ":" + style.getPropertyValue(name) + ";";
    }
    return text;
  }

  function pseudo(element, which) {
    const content = getComputedStyle(element, which).content;
    if (!content || content === "none" || content === "normal" || !/^["']/.test(content)) return null;
    const span = document.createElement("span");
    span.setAttribute("style", styleOf(element, which));
    span.textContent = content.slice(1, -1).replace(/\\(["'\\])/g, "$1");
    return span;
  }

  function copy(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.cloneNode();
    if (node.nodeType !== Node.ELEMENT_NODE || skip.has(node.tagName)) return null;
    if (node instanceof HTMLCanvasElement) {
      const image = document.createElement("img");
      image.src = node.toDataURL("image/png");
      image.setAttribute("style", styleOf(node));
      return image;
    }
    const clone = node.cloneNode(false);
    clone.setAttribute("style", styleOf(node));
    if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) clone.setAttribute("value", node.value);
    const before = pseudo(node, "::before");
    if (before) clone.append(before);
    for (const child of node.childNodes) {
      const copied = copy(child);
      if (copied) clone.append(copied);
    }
    const after = pseudo(node, "::after");
    if (after) clone.append(after);
    return clone;
  }

  function background() {
    const token = getComputedStyle(document.documentElement).getPropertyValue("--background").trim();
    for (const element of [document.body, document.documentElement]) {
      const color = getComputedStyle(element).backgroundColor;
      if (color && color !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(color)) return color;
    }
    return token || "#fff";
  }

  async function capture() {
    await document.fonts?.ready;
    const body = document.body;
    if (!body) throw new Error("The page is empty.");
    const width = Math.ceil(body.scrollWidth);
    const height = Math.ceil(body.scrollHeight);
    if (!width || !height) throw new Error("The page has no size.");
    const page = copy(body);
    const box = document.createElement("div");
    box.setAttribute("style", page.getAttribute("style"));
    Object.assign(box.style, { margin: "0", width: width + "px", height: height + "px", overflow: "hidden", boxSizing: "border-box" });
    box.append(...page.childNodes);
    const face = font ? '@font-face{font-family:"Outfit Variable";src:url(' + font + ') format("woff2");font-weight:100 900}' : "";
    const markup = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '"><style>' + face +
      '</style><foreignObject x="0" y="0" width="100%" height="100%">' + new XMLSerializer().serializeToString(box) + "</foreignObject></svg>";
    const image = new Image();
    image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(markup);
    await image.decode();
    const scale = Math.min(Math.max(2, devicePixelRatio || 1), 16384 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Cannot draw the page.");
    context.fillStyle = background();
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.scale(scale, scale);
    context.drawImage(image, 0, 0, width, height);
    return await new Promise((resolve, reject) => canvas.toBlob(
      (png) => png ? resolve(png) : reject(new Error("Cannot encode the page as PNG.")), "image/png"));
  }

  addEventListener("message", ({ source, data }) => {
    if (source !== parent) return;
    if (data?.type === "theme" && typeof data.outfit === "string" && data.outfit.startsWith("data:font/woff2;base64,")) font = data.outfit;
    if (data?.type !== "snapshot") return;
    capture().then(
      (png) => parent.postMessage({ type: "snapshot", id: data.id, png }, "*"),
      (error) => parent.postMessage({ type: "snapshot", id: data.id, error: String(error?.message || error) }, "*"),
    );
  });
})();