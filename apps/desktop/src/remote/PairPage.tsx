import { IconShare2 } from "@tabler/icons-react";
import { useEffect, useState, type ReactNode } from "react";

import logo from "@/assets/agent-os.svg";
import { Button } from "@/components/ui/button";
import { message } from "@/lib/utils";
import { pair as pairPhone, type Connection } from "./host";
import { PairScanner } from "./PairScanner";

function Screen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex h-full flex-col items-center justify-center-safe overflow-y-auto py-4 gap-4 bg-stone-50 px-8 text-center dark:bg-stone-950">
      <img src={logo} alt="" className="size-12" />
      <h1 className="font-heading text-xl font-semibold">{title}</h1>
      <div className="flex max-w-sm flex-col items-center gap-4 text-sm text-muted-foreground">{children}</div>
    </main>
  );
}

interface Props {
  code: string | null;
  /** An iPhone or iPad browser tab. The Home Screen app has its own storage and pairs by itself. */
  tab: boolean;
  pair(code: string): Promise<void>;
  onPaired(): void;
}

export function PairPage({ code: initialCode, tab, pair, onPaired }: Props) {
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState<string | null>(null);
  const code = scanned ?? initialCode;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connect = async () => {
    if (!code) return;
    setBusy(true);
    setError(null);
    try {
      await pair(code);
      onPaired();
    } catch (failure) {
      setError(message(failure));
      setBusy(false);
    }
  };
  const scan = (
    <Button disabled={busy} variant={code ? "outline" : "default"} onClick={() => setScanning(true)}>
      Scan QR code
    </Button>
  );
  if (scanning) return (
    <Screen title="Scan QR code">
      <PairScanner onCancel={() => setScanning(false)} onCode={value => {
        setScanning(false);
        setError(null);
        setScanned(value);
      }} />
    </Screen>
  );
  if (!code) return (
    <Screen title="Pair this phone">
      <p>On your computer, open Harness, then Settings → Phone → Show QR code.</p>
      {scan}
    </Screen>
  );
  const problem = error && <p role="alert" className="text-destructive">{error}</p>;
  if (tab && !scanned) return (
    <Screen title="Add Harness to your Home Screen">
      <p>Tap <IconShare2 aria-hidden className="inline size-4" /> Share, then Add to Home Screen. Open Harness from there within ten minutes to connect.</p>
      {problem}
      <p className="text-xs">In this browser you may have to pair again if you do not open Harness for a week.</p>
      <Button variant="ghost" disabled={busy} onClick={() => void connect()}>{busy ? "Connecting…" : "Use this browser instead"}</Button>
      {error && scan}
    </Screen>
  );
  return (
    <Screen title="Connect to your computer">
      <p>This device gets the same access to Harness as you have on the computer.</p>
      {problem}
      <Button disabled={busy} onClick={() => void connect()}>{busy ? "Connecting…" : "Connect"}</Button>
      {scan}
    </Screen>
  );
}

/** Says when the computer is out of reach. A short gap, as when the phone wakes, stays quiet. */
export function ConnectionNotice({ onState }: { onState(callback: (state: Connection) => void): () => void }) {
  const [state, setState] = useState<Connection>("connected");
  const [late, setLate] = useState(false);
  useEffect(() => onState(setState), [onState]);
  useEffect(() => {
    setLate(false);
    if (state !== "away") return;
    const timer = setTimeout(() => setLate(true), 1500);
    return () => clearTimeout(timer);
  }, [state]);
  if (state === "unpaired") return (
    <div className="fixed inset-0 z-[100]">
      <PairPage code={null} tab={false} pair={pairPhone} onPaired={() => location.reload()} />
    </div>
  );
  if (!late) return null;
  return (
    <p role="status" className="fixed inset-x-0 top-2 z-[100] mx-auto w-fit max-w-[90vw] rounded-full border bg-popover px-4 py-2 text-center text-xs text-popover-foreground shadow-lg">
      Reconnecting. Your computer may be restarting, asleep or offline.
    </p>
  );
}
