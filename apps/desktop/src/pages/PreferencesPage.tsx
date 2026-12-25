import { useEffect, useState } from "react";

import { ErrorText, Panel } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { message } from "@/lib/utils";

interface Loaded { text: string | null; error: string | null }

interface Props {
  loaded: Loaded | null;
  save(text: string): Promise<void>;
}

/** The field is as tall as its words, so the page waits for them instead of growing. */
export function usePreferences(load: () => Promise<string>, wanted: boolean): Loaded | null {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    load().then(
      (text) => { if (live) setLoaded({ text, error: null }); },
      (failure: unknown) => { if (live) setLoaded({ text: null, error: message(failure) }); },
    );
    return () => {
      live = false;
      setLoaded(null);
    };
  }, [load, wanted]);
  return loaded;
}

/** The user's own words on how work is split; the main agent gets them on its next turn. */
export function PreferencesPage({ loaded, save }: Props) {
  const [text, setText] = useState(loaded?.text ?? null);
  const [saved, setSaved] = useState(loaded?.text ?? "");
  const [stored, setStored] = useState(false);
  const [error, setError] = useState(loaded?.error ?? null);
  return (
    <section aria-label="Instructions">
      <Panel className="gap-3">
      <header>
        <h3 className="font-heading text-base font-semibold">Preferences</h3>
        <p className="text-xs text-muted-foreground">What the main agent should follow, such as who does what.</p>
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
              () => { setSaved(text); setStored(true); },
              (failure: unknown) => setError(message(failure)),
            );
          }}
        >
          Save
        </Button>
        {stored && text === saved && <span role="status" className="text-sm text-teal-800 dark:text-teal-200">Saved</span>}
      </div>
      {error && <ErrorText>{error}</ErrorText>}
      </Panel>
    </section>
  );
}
