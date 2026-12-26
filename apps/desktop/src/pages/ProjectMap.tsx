import { message } from "@/lib/utils";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Api } from "@/api";
import type { MapChoice } from "@/contracts/MapChoice";
import type { MapStatus } from "@/contracts/MapStatus";
import { Button } from "@/components/ui/button";

type Snapshot = { id: string; status?: MapStatus; error?: string; busy?: boolean };
const MapContext = createContext<{
  state: Snapshot;
  choose: (choice: MapChoice | null) => void;
} | null>(null);

export function ProjectMap({ id, request, children }: {
  id: string; request: Api["projectMap"]; children: ReactNode;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  useEffect(() => {
    let active = true;
    setSnapshot(undefined);
    if (request) {
      void request(id, null).then(
        status => { if (active) setSnapshot({ id, status }); },
        reason => { if (active) setSnapshot({ id, error: message(reason) }); },
      );
    }
    return () => { active = false; };
  }, [id, request]);

  const state = snapshot?.id === id ? snapshot : null;
  function choose(choice: MapChoice | null) {
    if (!request || !state || state.busy) return;
    const pending = { id, status: state.status, busy: true };
    setSnapshot(pending);
    void request(id, choice).then(
      status => setSnapshot(old => old === pending ? { id, status } : old),
      reason => setSnapshot(old => old === pending ? { id, status: state.status, error: message(reason) } : old),
    );
  }
  return <MapContext.Provider value={state && request ? { state, choose } : null}>
    {children}
  </MapContext.Provider>;
}

/** Lives in the project dialog: the map helps, but nothing waits for the answer. */
export function MapControl() {
  const context = useContext(MapContext);
  if (!context) return null;
  const { state, choose } = context;
  if (state.status === "Enabled") return <p className="text-xs text-muted-foreground">Agents use a map of this folder.</p>;
  return (
    <section aria-label="Folder map" className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/50 px-3 py-2 text-xs">
      <span className="flex-1 basis-44">A map of the folder’s features and tests helps agents find their way. It stays on this computer.</span>
      {state.error && <span role="alert" className="basis-full text-destructive">{state.error}</span>}
      {state.status ?
        <Button size="xs" disabled={state.busy} onClick={() => choose("Enable")}>Make a map</Button> :
        <Button size="xs" disabled={state.busy} onClick={() => choose(null)}>Try again</Button>}
      {state.status === "Ask" && <Button variant="ghost" size="xs" disabled={state.busy} onClick={() => choose("Decline")}>
        No thanks
      </Button>}
    </section>
  );
}
