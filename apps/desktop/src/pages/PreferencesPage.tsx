import { useEffect, useState } from "react";

import { ErrorText, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

interface Props {
  load(): Promise<string>;
  save(text: string): Promise<void>;
}

/** Lucas's own words on how work is split; the main agent gets them on its next turn. */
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
    <Page title="Preferences" description="How you want the work split, in your own words. The main agent reads this on its next turn and picks workers by it.">
      <Textarea
        aria-label="Preferences"
        className="min-h-72 text-[15px] leading-relaxed"
        placeholder={"UI and sketches to Claude, backend to Codex.\nAlways review on another provider than the builder.\nAsk me before adding a dependency."}
        value={text ?? ""}
        disabled={text === null}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex items-center gap-3">
        <Button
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
        {text !== null && text === saved && saved !== "" && <span className="text-sm text-muted-foreground">Saved</span>}
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </Page>
  );
}
