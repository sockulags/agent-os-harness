import { createApi, type Api } from "../api";
import type { remoteHost } from "./host";
import { onOpenThread, type PushAccess } from "./push";

const ON_COMPUTER = "This opens only on the computer.";

/** The app's own API over the network. What acts on the computer's screen has a phone's answer. */
export function remoteApi({ host, onReconnect }: ReturnType<typeof remoteHost>, push?: PushAccess): Api {
  const api = createApi(host);
  return {
    ...api,
    onReconnect,
    windowShell: async () => ({ glass: false, customFrame: false }),
    openMedia: async (path) => { window.open(api.mediaSrc(path), "_blank"); },
    revealMedia: async () => { throw new Error(ON_COMPUTER); },
    openThreadFolder: async () => { throw new Error(ON_COMPUTER); },
    openLogs: undefined,
    openViewer: undefined,
    viewerAnnotation: undefined,
    onViewerAnnotation: undefined,
    // The browser follows links itself.
    openWebLink: undefined,
    chooseProject: undefined,
    onOpenThread,
    phone: undefined,
    backup: undefined,
    push,
  };
}
