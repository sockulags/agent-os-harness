import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { type Api, inTauri, tauriApi } from "./api";
import { App } from "./App";
import { applyTheme, mergeDesign, type Design } from "./theme/tokens";
import defaultDesign from "./theme/design-system.json";
import "./global.css";

/** `?page=providers`, `settings`, `resources` or `?thread=<id>` opens that page first, for previews and screenshots. */
function initialPage() {
  const query = new URLSearchParams(window.location.search);
  const thread = query.get("thread");
  if (thread) return { kind: "thread" as const, id: thread };
  if (query.get("page") === "providers") return { kind: "providers" as const };
  if (query.get("page") === "settings") return { kind: "settings" as const };
  if (query.get("page") === "resources") return { kind: "resources" as const };
  return { kind: "new" as const };
}

async function start() {
  let api: Api = tauriApi;
  if (!inTauri() && import.meta.env.DEV) {
    // Browser preview during development only: sample data instead of the Rust core.
    api = (await import("./preview")).previewApi;
  }
  const override = await api.themeOverride().catch(() => null);
  applyTheme(mergeDesign(defaultDesign as Design, override));
  const theme = new URLSearchParams(window.location.search).get("theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;

  const root = document.getElementById("root");
  if (root) {
    createRoot(root).render(
      <StrictMode>
        <App api={api} initial={initialPage()} />
      </StrictMode>,
    );
  }
}

void start();
