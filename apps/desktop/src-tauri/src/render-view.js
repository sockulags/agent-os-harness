(() => {
  // In a window the page is centred and magnified as a whole: the body keeps the width it had
  // at 100%, so zooming enlarges the page instead of reflowing it. In the thread nothing changes.
  const post = (type, data) => parent.postMessage({ type, ...data }, "*");
  const root = document.documentElement;
  const limits = [0.1, 8];
  let windowed = false;
  let zoom = 1;
  let chosen = false;
  let saved = null;
  let layout = null;
  const clamp = (value, [low, high]) => Math.min(high, Math.max(low, value));

  function restore() {
    if (!saved || !document.body) return;
    root.style.zoom = saved.zoom;
    Object.assign(document.body.style, saved.body);
  }

  function measure() {
    const body = document.body;
    if (!windowed || !body) return false;
    if (!saved) {
      const { width, marginLeft, marginRight, marginTop } = body.style;
      saved = { zoom: root.style.zoom, body: { width, marginLeft, marginRight, marginTop } };
    }
    restore();
    // Read every length now: the live style would report the centring margins set below.
    const style = getComputedStyle(body);
    const value = (name) => parseFloat(style[name]) || 0;
    const sizes = Object.fromEntries(["marginLeft", "marginRight", "marginTop", "marginBottom", "paddingLeft",
      "paddingRight", "borderLeftWidth", "borderRightWidth"].map((name) => [name, value(name)]));
    const px = (name) => sizes[name];
    const range = document.createRange();
    range.selectNodeContents(body);
    const content = Math.ceil(range.getBoundingClientRect().width);
    const frame = style.boxSizing === "border-box"
      ? px("paddingLeft") + px("paddingRight") + px("borderLeftWidth") + px("borderRightWidth") : 0;
    if (content > 0) {
      body.style.width = content + frame + "px";
      body.style.marginLeft = body.style.marginRight = "auto";
    }
    const width = Math.max(1, content + frame + px("marginLeft") + px("marginRight"));
    layout = { width, height: Math.max(1, body.scrollHeight + px("marginTop") + px("marginBottom")), top: px("marginTop") };
    return true;
  }

  // The scale that shows the whole page in the window.
  const fitting = () => Math.min((innerWidth - 32) / layout.width, (innerHeight - 32) / layout.height);

  function apply() {
    if (!layout) return;
    // A first look fills the window up to twice the size but never shrinks text.
    if (!chosen) zoom = clamp(fitting(), [1, 2]);
    root.style.zoom = String(zoom);
    const room = innerHeight / zoom - layout.height;
    document.body.style.marginTop = layout.top + Math.max(0, room / 2) + "px";
    post("zoom", { zoom });
  }

  function arrange() {
    if (measure()) apply();
  }

  function act(action) {
    if (!windowed || !layout) return;
    chosen = true;
    if (action === "in") zoom = clamp(zoom * 1.25, limits);
    else if (action === "out") zoom = clamp(zoom / 1.25, limits);
    else if (action === "reset") zoom = 1;
    else if (action === "fit") zoom = clamp(fitting(), limits);
    else if (typeof action === "number" && Number.isFinite(action)) zoom = clamp(zoom * action, limits);
    else return;
    apply();
  }

  // Registered before the sizing bridge, so the thread measures the page without these styles.
  addEventListener("message", ({ source, data }) => {
    if (source !== parent) return;
    if (data?.type === "mode") {
      windowed = data.inline === false;
      if (windowed) arrange();
      else {
        restore();
        saved = layout = null;
        chosen = false;
        zoom = 1;
      }
    }
    if (data?.type === "view") act(data.action);
  });
  addEventListener("resize", arrange);
  addEventListener("load", arrange);
  document.fonts?.addEventListener?.("loadingdone", arrange);
  addEventListener("wheel", (event) => {
    if (!windowed || !event.ctrlKey) return;
    event.preventDefault();
    act(Math.exp(-event.deltaY * 0.002));
  }, { passive: false });
  addEventListener("keydown", (event) => {
    if (!windowed || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    const action = { "+": "in", "=": "in", "-": "out", "0": "reset" }[event.key];
    if (!action) return;
    event.preventDefault();
    act(action);
  }, true);
})();