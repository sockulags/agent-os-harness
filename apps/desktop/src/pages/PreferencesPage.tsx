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
    <Page title="Preferences" description="Describe how to split the work. The main agent uses these instructions to choose workers on its next turn.">
      <Textarea
        aria-label="Preferences"
        className="min-h-56 rounded-2xl border-foreground/10 bg-white/70 p-4 text-[0.9375rem] leading-relaxed shadow-sm focus-visible:ring-teal-600/20 md:min-h-72 md:text-[0.9375rem] dark:bg-white/[0.05]"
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
        {text !== null && text === saved && saved !== "" && <span role="status" className="text-sm text-teal-800 dark:text-teal-200">Saved</span>}
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </Page>
  );
}
