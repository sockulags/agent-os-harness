import { useEffect, useState } from "react";

import { ErrorText, Page, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import { message } from "@/lib/utils";
import type { PushAccess, PushState } from "@/remote/push";

const WHY: Record<Exclude<PushState, "on" | "off">, string> = {
  denied: "This phone does not allow notifications from Harness. Allow them in the phone's settings, under Notifications → Harness, or in the browser's settings for this page. Then come back here.",
  tab: "Notifications work only in the Home Screen app. Tap Share, then Add to Home Screen, and open Harness from there.",
  unsupported: "This browser cannot show notifications from a web app. On an iPhone or iPad you need iOS 16.4 or later.",
};

/** On a phone: turns that phone's own notifications on and off. */
export function NotificationsPage({ push }: { push: PushAccess }) {
  const [state, setState] = useState<PushState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const look = () => {
      if (document.visibilityState === "visible") push.state().then(setState, (failure: unknown) => setError(message(failure)));
    };
    look();
    // The user may come back from the phone's settings.
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [push]);
  const run = (work: Promise<PushState>) => {
    setBusy(true);
    setError(null);
    void work.then(setState, (failure: unknown) => setError(message(failure))).finally(() => setBusy(false));
  };
  return (
    <Page title="Notifications" description="Hear from Harness on this phone while the app is closed.">
      {error && <ErrorText>{error}</ErrorText>}
      <Panel className="gap-3">
        <p className="text-sm">You hear when a thread needs an answer, hits a problem or finishes. Tap the notification to open the thread.</p>
        {(state === "on" || state === "off") && (
          <div className="flex flex-wrap items-center gap-3">
            <p role="status" className="min-w-0 flex-1 text-sm font-medium">{state === "on" ? "On for this phone" : "Off for this phone"}</p>
            {state === "on"
              ? <Button variant="outline" size="sm" disabled={busy} onClick={() => run(push.disable())}>{busy ? "Turning off…" : "Turn off"}</Button>
              : <Button size="sm" disabled={busy} onClick={() => run(push.enable())}>{busy ? "Turning on…" : "Turn on notifications"}</Button>}
          </div>
        )}
        {state && state !== "on" && state !== "off" && <p role="status" className="text-sm">{WHY[state]}</p>}
        {(state || error) && <>
        <p className="text-xs text-muted-foreground">A notification holds the thread’s title and what happened, never messages or code. It is encrypted for this phone and goes through Apple’s, Google’s or another browser maker’s push service, which can see that it was sent and when.</p>
        <p className="text-xs text-muted-foreground">None come while notifications are turned off for all of Harness, under General.</p>
        </>}
      </Panel>
    </Page>
  );
}
