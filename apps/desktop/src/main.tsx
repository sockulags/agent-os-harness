import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { type Api, inTauri, tauriApi } from "./api";
import { App } from "./App";
import { applyTheme, mergeDesign, type Design } from "./theme/tokens";
import defaultDesign from "./theme/design-system.json";
import "./global.css";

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
        <App api={api} />
      </StrictMode>,
    );
  }
}

void start();
