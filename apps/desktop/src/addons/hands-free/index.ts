import { lazy } from "react";
import { IconMicrophone } from "@tabler/icons-react";

import type { Addon } from "../addon";

export const handsFree: Addon = {
  id: "handsFree",
  name: "Hands-free",
  about: "Think out loud while you work. Ideas become notes, and what you ask for goes to the right agent. It follows each thread's permissions.",
  Icon: IconMicrophone,
  panel: {
    Panel: lazy(() => import("./HandsFree")),
    keys: [["Ctrl+J", "Hands-free"], ["Ctrl+Shift+J", "Turn its microphone on or off"]],
  },
};
