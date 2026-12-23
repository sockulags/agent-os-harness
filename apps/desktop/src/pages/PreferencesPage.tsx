import { useEffect, useState } from "react";

import { ErrorText, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

interface Props {
  load(): Promise<string>;
  save(text: string): Promise<void>;
}

/** The user's own words on how work is split; the main agent gets them on its next turn. */
export function PreferencesPage({ load, save }: Props) {
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    load().then(
      (current) => {
        setText(current);
        setSaved(current);
      },
      (failure: unknown) => setError(String(failure)),
    );
  }, [load]);
  return (
    <section aria-label="Instructions">
      <Panel className="gap-3">
      <header>
        <h3 className="font-heading text-base font-semibold">Preferences</h3>
        <p className="text-xs text-muted-foreground">How to split the work. The main agent follows this from its next turn.</p>
      </header>
      <Textarea
        aria-label="Preferences"
        className="min-h-24 rounded-xl border-foreground/10 bg-white/70 p-3 text-sm leading-relaxed focus-visible:ring-teal-600/20 dark:bg-white/[0.05]"
        placeholder={"UI and sketches to Claude, backend to Codex.\nAlways review on another provider than the builder.\nAsk me before adding a dependency."}
        value={text ?? ""}
        disabled={text === null}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex items-center gap-3">
        <Button
          size="sm"
          disabled={text === null || text === saved}
          onClick={() => {
            if (text === null) return;
            setError(null);
            save(text).then(
              () => setSaved(text),
              (failure: unknown) => setError(String(failure)),
            );
          }}
        >
          Save
        </Button>
        {text !== null && text === saved && saved !== "" && <span role="status" className="text-sm text-teal-800 dark:text-teal-200">Saved</span>}
      </div>
      {error && <ErrorText>{error}</ErrorText>}
      </Panel>
    </section>
  );
}
