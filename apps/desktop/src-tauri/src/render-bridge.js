(() => {
  const post = (type, data) => parent.postMessage({ type, ...data }, "*");
  document.addEventListener("pointerenter", () => post("hover", { active: true }));
  document.addEventListener("pointerleave", () => post("hover", { active: false }));
  const standalone = document.currentScript?.hasAttribute("data-standalone") === true;
  // A low-priority layer supplies missing tokens. Inline styles would override
  // :root rules and even lock a page's own light/dark palette in place.
  let defaults;
  if (!standalone) {
    const sheet = document.createElement("style");
    sheet.textContent = "@layer harness { :where(html) {} }";
    document.head.prepend(sheet);
    defaults = sheet.sheet.cssRules[0].cssRules[0].style;
  }
  let library;
  let fontStarted = false;
  let palette = [];
  function themeCharts() {
    const chart = window.Chart;
    if (!chart?.defaults?.scale || !chart.instances || !chart.register) return;
    const css = getComputedStyle(document.documentElement);
    palette = [3, 6, 2, 5, 1, 4].map((n) => css.getPropertyValue("--chart-" + n).trim());
    if (library !== chart) {
      library = chart;
      // Chart.js snapshots scale colours on creation unless they're scriptable.
      chart.defaults.scale.ticks.color = () => chart.defaults.color;
      chart.defaults.scale.grid.color = () => chart.defaults.borderColor;
      chart.defaults.scale.border.color = () => chart.defaults.borderColor;
      chart.register({
        id: "harnessPalette",
        beforeInit(instance) {
          if (!instance.options.plugins?.colors?.enabled) return;
          instance.data.datasets.forEach((dataset, index) => {
            if (dataset.backgroundColor != null || dataset.borderColor != null) return;
            const type = dataset.type || instance.config.type;
            const slices = ["doughnut", "pie", "polarArea"].includes(type);
            const color = (ctx) => palette[(slices ? ctx.dataIndex ?? 0 : index) % palette.length] || chart.defaults.color;
            dataset.backgroundColor = color;
            dataset.borderColor = slices ? () => chart.defaults.borderColor : color;
          });
        },
      });
    }
    chart.defaults.color = css.getPropertyValue("--foreground").trim() || css.color;
    chart.defaults.borderColor = css.getPropertyValue("--border").trim() || chart.defaults.borderColor;
    chart.defaults.font.family = css.fontFamily;
    for (const instance of Object.values(chart.instances)) instance.update("none");
  }
  document.addEventListener("load", (event) => {
    if (!standalone && event.target instanceof HTMLScriptElement && window.Chart !== library) themeCharts();
  }, true);
  addEventListener("message", ({ source, data }) => {
    if (!defaults || source !== parent || data?.type !== "theme") return;
    for (const [name, value] of Object.entries(data.variables)) {
      if (name.startsWith("--")) defaults.setProperty(name, value);
    }
    defaults.colorScheme = data.dark ? "dark" : "light";
    // A sandboxed document cannot use the parent WebView's installed web fonts.
    if (!fontStarted && typeof data.outfit === "string" && data.outfit.startsWith("data:font/woff2;base64,")) {
      fontStarted = true;
      const font = new FontFace("Outfit Variable", "url(" + data.outfit + ")", { weight: "100 900" });
      document.fonts.add(font);
      font.load().then(themeCharts, () => document.fonts.delete(font));
    }
    themeCharts();
    dispatchEvent(new Event("harness-theme"));
  });
  const report = (message) => post("error", { message: String(message) });
  const original = console.error.bind(console);
  console.error = (...args) => {
    original(...args);
    report(args.map(String).join(" "));
  };
  addEventListener("error", (e) => report(e.message || "Page error"));
  addEventListener("unhandledrejection", (e) => report(e.reason));
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") post("escape");
  }, true);
  // In the thread the page has no scrollbars of its own: it grows to its height, and a page wider
  // than the thread is scaled down to fit. In a window it scrolls normally.
  let inline = !standalone;
  let previousOverflow;
  let scale = 1;
  let originalZoom;
  let resize = () => {};
  function fit() {
    const root = document.documentElement;
    const body = document.body;
    if (!body) return;
    if (inline && previousOverflow === undefined) {
      previousOverflow = root.style.overflow;
      root.style.overflow = "hidden";
    } else if (!inline && previousOverflow !== undefined) {
      root.style.overflow = previousOverflow;
      previousOverflow = undefined;
    }
    // A zoomed body's scrollWidth uses unscaled CSS pixels. Measuring it again at
    // the previous zoom can halve even a responsive figure after a narrow layout.
    if (scale !== 1) body.style.zoom = originalZoom;
    else originalZoom = body.style.zoom;
    scale = 1;
    const available = root.clientWidth;
    if (!inline || available <= 0) return;
    const natural = Math.max(root.scrollWidth, body.scrollWidth);
    if (natural > available + 1) {
      scale = Math.max(0.5, available / natural);
      body.style.zoom = String(scale);
    }
  }
  addEventListener("message", ({ source, data }) => {
    if (source !== parent || data?.type !== "mode") return;
    inline = data.inline !== false;
    fit();
    resize();
  });
  addEventListener("DOMContentLoaded", () => {
    const body = document.body;
    resize = () => {
      fit();
      const style = getComputedStyle(body);
      const margins = parseFloat(style.marginTop) + parseFloat(style.marginBottom);
      // Client rects are zoomed; scroll sizes are in the body's own units.
      const height = Math.max(body.getBoundingClientRect().bottom + parseFloat(style.marginBottom) * scale, (body.scrollHeight + margins) * scale);
      post("height", { height: Math.ceil(height) });
    };
    new ResizeObserver(() => resize()).observe(body);
    addEventListener("resize", () => resize());
    resize();
  });
  post("ready", { standalone });
})();
