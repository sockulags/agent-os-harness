(() => {
  const post = (type, data) => parent.postMessage({ type, ...data }, "*");
  document.addEventListener("pointerenter", () => post("hover", { active: true }));
  document.addEventListener("pointerleave", () => post("hover", { active: false }));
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
    if (event.target instanceof HTMLScriptElement && window.Chart !== library) themeCharts();
  }, true);
  addEventListener("message", ({ source, data }) => {
    if (source !== parent || data?.type !== "theme") return;
    const root = document.documentElement;
    for (const [name, value] of Object.entries(data.variables)) {
      if (name.startsWith("--")) root.style.setProperty(name, value);
    }
    root.style.colorScheme = data.dark ? "dark" : "light";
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
  addEventListener("DOMContentLoaded", () => {
    const body = document.body;
    const resize = () => {
      const style = getComputedStyle(body);
      const height = Math.max(body.scrollHeight, body.offsetHeight)
        + parseFloat(style.marginTop) + parseFloat(style.marginBottom);
      post("height", { height: Math.ceil(height) });
    };
    new ResizeObserver(resize).observe(body);
    resize();
  });
  post("ready");
})();
