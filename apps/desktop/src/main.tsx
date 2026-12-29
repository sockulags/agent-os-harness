import { message } from "@/lib/utils";
import { invoke } from "@tauri-apps/api/core";
import { recoverLaunches } from "./pages/launchNotes";
import { read } from "./pages/localDraft";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { type Api, tauriApi } from "./api";
import { forAudience, inTauri } from "./host";
import type { ViewerRequest } from "./contracts/ViewerRequest";
import { App } from "./App";
import { settingsSection } from "./components/settings-dialog";
import { ErrorBoundary } from "./components/error-boundary";
import { applyDisplay, followDisplay } from "./display";
import { applyTheme } from "./theme/tokens";
import "./index.css";

/** `?page=providers`, `settings`, `system` or `?thread=<id>` opens that page first, for previews and screenshots. */
function initialPage(last: string) {
  const query = new URLSearchParams(window.location.search);
  const thread = query.get("thread");
  if (thread) return { kind: "thread" as const, id: thread };
  const section = settingsSection(query.get("page"));
  if (section) return { kind: section };
  if (last) return { kind: "thread" as const, id: last };
  return { kind: "new" as const };
}

async function start() {
  if (forAudience()) return (await import("./addons/windows")).startAudience(document.getElementById("root")!);
  let api: Api = tauriApi;
  if (!inTauri() && import.meta.env.DEV) {
    // Browser preview during development only: sample data instead of the Rust core.
    api = (await import("./preview")).previewApi;
    if (new URLSearchParams(location.search).has("hold")) api = (await import("./fixtures/hold")).holdAnswers(api);
  } else if (!inTauri()) {
    api = await (await import("./remote/open")).openRemote();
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
        root.textContent = "Could not open this result. " + message(error);
      }
      return;
    }
  }

  // Text drawn before its font arrives would be set again, a little taller.
  await document.fonts?.load("1em \"Outfit Variable\"").catch(() => undefined);
  const restore = !import.meta.env.DEV || inTauri() || new URLSearchParams(location.search).has("restore");
  if (restore) recoverLaunches();
  const last = restore ? read("harness.lastThread") : "";
  if (restore) await api.restoreNewFiles?.().catch(() => undefined);
  const root = document.getElementById("root");
  if (root) {
    createRoot(root).render(
      <StrictMode>
        <ErrorBoundary name="Squad" report={api.reportUiError}>
          <App api={api} restore={restore} initial={initialPage(last)} />
        </ErrorBoundary>
      </StrictMode>,
    );
  }
}

void start();
