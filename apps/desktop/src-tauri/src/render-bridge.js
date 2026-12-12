(() => {
  const post = (type, data) => parent.postMessage({ type, ...data }, "*");
  addEventListener("message", ({ source, data }) => {
    if (source !== parent || data?.type !== "theme") return;
    const root = document.documentElement;
    for (const [name, value] of Object.entries(data.variables)) {
      if (name.startsWith("--")) root.style.setProperty(name, value);
    }
    root.style.colorScheme = data.dark ? "dark" : "light";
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
