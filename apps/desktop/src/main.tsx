import { invoke } from "@tauri-apps/api/core";
import { recoverLaunches } from "./pages/launchNotes";
import { read } from "./pages/localDraft";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { type Api, inTauri, tauriApi } from "./api";
import type { ViewerRequest } from "./contracts/ViewerRequest";
import { App } from "./App";
import { ErrorBoundary } from "./components/error-boundary";
import { applyDisplay, followDisplay } from "./display";
import { applyTheme } from "./theme/tokens";
import "./index.css";

/** `?page=providers`, `settings`, `resources` or `?thread=<id>` opens that page first, for previews and screenshots. */
function initialPage(last: string) {
  const query = new URLSearchParams(window.location.search);
  const thread = query.get("thread");
  if (thread) return { kind: "thread" as const, id: thread };
  if (query.get("page") === "providers") return { kind: "providers" as const };
  if (query.get("page") === "permissions") return { kind: "permissions" as const };
  if (query.get("page") === "skills") return { kind: "skills" as const };
  if (query.get("page") === "settings") return { kind: "settings" as const };
  if (query.get("page") === "automations") return { kind: "automations" as const };
  if (query.get("page") === "storage") return { kind: "storage" as const };
  if (query.get("page") === "resources") return { kind: "resources" as const };
  if (last) return { kind: "thread" as const, id: last };
  return { kind: "new" as const };
}

async function start() {
  let api: Api = tauriApi;
  if (!inTauri() && import.meta.env.DEV) {
    // Browser preview during development only: sample data instead of the Rust core.
    api = (await import("./preview")).previewApi;
  }
  applyTheme(await api.themeOverride().catch(() => null));
  applyDisplay();
  followDisplay();

  if (inTauri()) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const current = getCurrentWindow();
    if (current.label.startsWith("viewer-")) {
      const root = document.getElementById("root")!;
      try {
        const [request, { ViewerApp }] = await Promise.all([
          invoke<ViewerRequest>("viewer_content"),
          import("./ViewerApp"),
        ]);
        createRoot(root).render(<ViewerApp api={api} request={request} close={() => void current.close()} />);
      } catch (error) {
        root.textContent = "Could not open this result. " + String(error);
      }
      return;
    }
  }

  const restore = inTauri() || new URLSearchParams(location.search).has("restore");
  if (restore) recoverLaunches();
  const last = restore ? read("harness.lastThread") : "";
  if (restore) await api.restoreNewFiles?.().catch(() => undefined);
  const root = document.getElementById("root");
  if (root) {
    createRoot(root).render(
      <StrictMode>
        <ErrorBoundary name="Harness" report={api.reportUiError}>
          <App api={api} restore={restore} initial={initialPage(last)} />
        </ErrorBoundary>
      </StrictMode>,
    );
  }
}

void start();
