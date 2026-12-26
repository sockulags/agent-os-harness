import { Button } from "@/components/ui/button";

const EXAMPLES = [
  "Explain how this code is built and where to start reading",
  "Find a bug that users would notice, and fix it",
  "Add tests where they are missing most",
];

/** Under the first message: what one can ask for. Gone after the first thread. */
export function FirstRun({ onExample }: { onExample(text: string): void }) {
  return (
    <section aria-label="Getting started" className="flex flex-col gap-3 text-sm">
      <h2 className="font-medium">Start from an idea</h2>
      <ul className="flex flex-col gap-2">
        {EXAMPLES.map((text) => (
          <li key={text}>
            <Button variant="outline" className="h-auto min-h-10 w-full justify-start py-2 text-left font-normal whitespace-normal" onClick={() => onExample(text)}>{text}</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
