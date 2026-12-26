import type { MainAgentChoice } from "../contracts/MainAgentChoice";
import { Button } from "@/components/ui/button";
import { providerName } from "@/lib/utils";

const EXAMPLES = [
  "Explain how this code is built and where to start reading",
  "Find a bug that users would notice, and fix it",
  "Add tests where they are missing most",
];

/** Under the first message: which agents answer, and what one can ask for. Gone after the first thread. */
export function FirstRun({ agents, onExample, onProviders }: { agents: MainAgentChoice[]; onExample(text: string): void; onProviders(): void }) {
  const ready = agents.filter((agent) => agent.available).map((agent) => providerName(agent.provider));
  return (
    <section aria-label="Getting started" className="flex flex-col gap-3 text-sm">
      <h2 className="font-medium">Start from an idea</h2>
      <p className="-mt-2 text-muted-foreground">Pressing one puts it in the field above. You can change it before you send.</p>
      <ul className="flex flex-col gap-2">
        {EXAMPLES.map((text) => (
          <li key={text}>
            <Button variant="outline" className="h-auto min-h-10 w-full justify-start py-2 text-left font-normal whitespace-normal" onClick={() => onExample(text)}>{text}</Button>
          </li>
        ))}
      </ul>
      {ready.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
          <span aria-hidden className="size-2 rounded-full bg-emerald-500" />
          {new Intl.ListFormat("en").format(ready)} {ready.length === 1 ? "is" : "are"} connected.
          <Button variant="link" className="h-auto p-0" onClick={onProviders}>Providers</Button>
        </p>
      )}
    </section>
  );
}
