import { createRoot } from "react-dom/client";

import type { Api } from "../api";
import { remoteApi } from "./api";
import { tabOnApple } from "./device";
import { pair, remoteHost, session } from "./host";
import { ConnectionNotice, PairPage } from "./PairPage";
import { remotePush } from "./push";

/** Fits the page to what the on-screen keyboard leaves, and keeps iOS from zooming in on fields. */
function fitScreen() {
  document.querySelector("meta[name=viewport]")
    ?.setAttribute("content", "width=device-width, initial-scale=1, maximum-scale=1");
  const view = window.visualViewport;
  if (!view) return;
  const fit = () => {
    if (view.scale > 1.01) return;
    // The keyboard shrinks the visual viewport while the layout viewport stays tall.
    document.documentElement.toggleAttribute("data-keyboard", window.innerHeight - view.height > 100);
    document.documentElement.style.height = `${view.height}px`;
    window.scrollTo(0, 0);
  };
  view.addEventListener("resize", fit);
  fit();
}

/** The API once this device is paired. Until then, this shows how to pair. */
export async function openRemote(): Promise<Api> {
  fitScreen();
  const query = new URLSearchParams(location.search);
  const code = query.get("pair");
  // An unreachable computer is not a reason to pair again; the notice says it is away.
  if (await session() === false) {
    const root = createRoot(document.getElementById("root")!);
    await new Promise<void>((resolve) => root.render(
      <PairPage code={code} tab={tabOnApple()} pair={pair} onPaired={resolve} />,
    ));
    root.unmount();
  }
  if (code) {
    query.delete("pair");
    history.replaceState(null, "", location.pathname + (query.size ? `?${query}` : ""));
  }
  const remote = remoteHost();
  remote.start();
  const notice = document.createElement("div");
  document.body.append(notice);
  createRoot(notice).render(<ConnectionNotice onState={remote.onState} />);
  const push = remotePush(remote.host);
  // It tries again the next time the app opens.
  void push.start().catch(() => undefined);
  return remoteApi(remote, push.access);
}
