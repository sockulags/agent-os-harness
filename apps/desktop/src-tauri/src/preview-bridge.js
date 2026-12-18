// Optional for a local development page. Bundled in sandboxed HTML results.
// The host sends no credentials, chat, user text or repository paths.
(() => {
  if (parent === window) return;
  let channel;
  let errors = 0;
  let resources = 0;
  const statuses = new Set();
  const report = () => {
    if (channel) parent.postMessage({ type: "preview-counts", channel, errors, resources, statuses: [...statuses] }, "*");
  };
  // The Resource Timing API omits status codes for opaque responses.
  if (typeof PerformanceObserver !== "undefined") {
    new PerformanceObserver(entries => {
      for (const item of entries.getEntries()) {
        if (item.responseStatus >= 400 && item.responseStatus < 600 && statuses.size < 6) {
          statuses.add(item.responseStatus);
          report();
        }
      }
    }).observe({ entryTypes:["resource"] });
  }
  const problem = event => {
    if (event?.target && event.target !== window) resources++;
    else errors++;
    if (errors + resources <= 100) report();
  };
  addEventListener("error", problem, true);
  addEventListener("unhandledrejection", problem);
  const log = console.error;
  console.error = function (...args) {
    problem();
    return log.apply(console, args);
  };
  const roles = { BUTTON:"button", A:"link", INPUT:"textbox", TEXTAREA:"textbox", SELECT:"combobox", IMG:"img" };
  const changed = () => { if (channel) parent.postMessage({ type: "preview-change", channel }, "*"); };
  const observer = new MutationObserver(changed);
  addEventListener("scroll", changed, true);
  addEventListener("input", changed, true);
  addEventListener("message", ({ source, data }) => {
    if (source !== parent || !data || typeof data.channel !== "string") return;
    if (data.type === "preview-watch") {
      channel = data.channel;
      observer.disconnect();
      if (data.inspect) observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      report();
    }
    if (data.type !== "preview-pick" || data.channel !== channel) return;
    const element = document.elementFromPoint(data.x, data.y)?.closest("button,a[href],input,textarea,select,img,[role],h1,h2,h3,h4,h5,h6");
    if (!element) return;
    const type = element.getAttribute("type");
    const role = element.getAttribute("role") || (element.tagName === "INPUT" && ["checkbox","radio"].includes(type)
      ? type : roles[element.tagName] || "heading");
    const box = element.getBoundingClientRect();
    const x = Math.max(0, Math.floor(box.left)), y = Math.max(0, Math.floor(box.top));
    const width = Math.min(innerWidth, Math.ceil(box.right)) - x;
    const height = Math.min(innerHeight, Math.ceil(box.bottom)) - y;
    parent.postMessage({ type: "preview-picked", channel, pin: data.pin, role, x, y, width, height }, "*");
  });
})();
