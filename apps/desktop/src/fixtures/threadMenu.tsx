import { fireEvent, screen } from "@testing-library/react";
import { useRef, useState } from "react";

import type { ThreadMeta } from "../contracts/ThreadMeta";
import { type ProjectApi, ThreadFolder, threadFolder } from "../pages/ProjectButton";
import { ThreadMenu } from "../pages/ThreadMenu";

/** Picks a line in the thread's own menu, the way a user does. */
export async function pickInThreadMenu(name: string | RegExp) {
  fireEvent.click(await screen.findByRole("button", { name: /^More( ·|$)/ }));
  fireEvent.click(await screen.findByRole("menuitem", { name }));
}

/** The menu and the folder it opens, without the rest of the thread. */
export function FolderInMenu({ api, meta, origin }: { api: ProjectApi; meta: ThreadMeta; origin?: string }) {
  const opener = useRef<() => void>(null);
  const [waiting, setWaiting] = useState(false);
  return (
    <>
      <ThreadMenu folder={{ name: threadFolder(meta, origin), waiting, open: () => opener.current?.() }} onPreview={() => undefined} onFind={() => undefined} />
      <ThreadFolder api={api} meta={meta} origin={origin} opener={opener} onWaiting={setWaiting} />
    </>
  );
}
