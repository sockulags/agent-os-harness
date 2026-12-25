import { useCallback, useEffect, useState } from "react";

import type { PhoneAccess } from "@/api";
import { ErrorText, Page, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import type { PairingCode } from "@/contracts/PairingCode";
import type { RemoteStatus } from "@/contracts/RemoteStatus";
import { message } from "@/lib/utils";

const day = (seconds: number) => new Date(seconds * 1000).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });

/** Turns phone access on, pairs a phone with a QR code and removes phones. */
export function PhonePage({ phone }: { phone: PhoneAccess }) {
  const [status, setStatus] = useState<RemoteStatus | null>(null);
  const [code, setCode] = useState<PairingCode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fail = (failure: unknown) => setError(message(failure));
  const refresh = useCallback(() => phone.status().then(setStatus, fail), [phone]);
  useEffect(() => {
    void refresh();
    return phone.onChanged(() => {
      // A phone just used the code, or the address changed.
      setCode(null);
      void refresh();
    });
  }, [phone, refresh]);
  useEffect(() => {
    if (!code) return;
    const timer = setTimeout(() => setCode(null), Math.max(0, code.expiresAt * 1000 - Date.now()));
    return () => clearTimeout(timer);
  }, [code]);
  const run = async <T,>(work: Promise<T>, done: (result: T) => void) => {
    setBusy(true);
    setError(null);
    await work.then(done, fail);
    setBusy(false);
  };
  const toggle = (enabled: boolean) => {
    setCode(null);
    void run(phone.enable(enabled), setStatus);
  };

  return (
    <Page title="Phone" description="Use Harness from your phone while this computer does the work.">
      {error && <ErrorText>{error}</ErrorText>}
      {status && !status.enabled && (
        <Panel className="gap-3">
          <p className="text-sm">Install Tailscale on this computer and on your phone, and sign in to the same account on both. Only devices in your Tailscale network can reach Harness, and only paired phones can use it.</p>
          <p className="text-sm text-muted-foreground">While phone access is on, Harness starts when you sign in to Windows, stays open in the tray and keeps the computer from going to sleep by itself. If Windows restarts, someone has to sign in before the phone can connect again.</p>
          <Button className="self-start" disabled={busy} onClick={() => toggle(true)}>{busy ? "Turning on…" : "Turn on phone access"}</Button>
        </Panel>
      )}
      {status?.enabled && (
        <>
          <Panel className="gap-3">
            <div className="flex flex-wrap items-center gap-3" role="status">
              <p className="min-w-0 flex-1 basis-56 text-sm wrap-anywhere">
                {status.address ? <>Ready at <span className="font-medium">{status.address}</span></> : status.problem ?? "Getting an address from Tailscale…"}
              </p>
              {status.help && <a className="text-sm text-primary underline" href={status.help} target="_blank" rel="noreferrer">Open Tailscale’s page</a>}
              <Button variant="outline" size="sm" disabled={busy} onClick={() => toggle(false)}>Turn off</Button>
            </div>
            {status.warnings.map((warning) => <p key={warning} className="text-sm text-amber-800 dark:text-amber-300">{warning}</p>)}
            {status.address && !code && (
              <Button className="self-start" disabled={busy} onClick={() => void run(phone.pair(), setCode)}>Show QR code</Button>
            )}
            {code && (
              <div className="flex flex-wrap items-center gap-5">
                <img alt="QR code that pairs a phone" className="size-60 rounded-xl bg-white p-2" src={`data:image/svg+xml,${encodeURIComponent(code.qr)}`} />
                <ol className="flex min-w-0 flex-1 basis-56 list-decimal flex-col gap-2 pl-5 text-sm">
                  <li>Check that Tailscale is on in the phone.</li>
                  <li>Scan the code with the camera and open the link in Safari.</li>
                  <li>Tap Share, then Add to Home Screen.</li>
                  <li>Open Harness from the Home Screen and tap Connect.</li>
                </ol>
                <p className="basis-full text-xs text-muted-foreground">The code pairs one phone and works until {day(code.expiresAt)}. A paired phone can do everything you can do in Harness.</p>
              </div>
            )}
          </Panel>
          <Panel className="gap-2">
            <h3 className="font-heading text-base font-semibold">Paired phones</h3>
            {status.devices.length === 0 && <p className="text-sm text-muted-foreground">No phones yet.</p>}
            <ul className="flex flex-col divide-y divide-black/[0.05] dark:divide-white/[0.05]" aria-label="Paired phones">
              {status.devices.map((device) => (
                <li key={device.id} className="flex items-center gap-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{device.name}</p>
                    <p className="text-xs text-muted-foreground">Paired {day(device.pairedAt)} · Last used {day(device.seenAt)}</p>
                  </div>
                  <Button variant="outline" size="sm" disabled={busy} aria-label={`Remove ${device.name}`} onClick={() => void run(phone.forget(device.id), setStatus)}>Remove</Button>
                </li>
              ))}
            </ul>
          </Panel>
        </>
      )}
    </Page>
  );
}
