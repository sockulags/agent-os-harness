import { useState } from "react";
import { IconBook2, IconCheck, IconMicrophone, IconX } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { DictationLanguage } from "@/contracts/DictationLanguage";
import { message } from "@/lib/utils";
import { read, write } from "@/pages/localDraft";
import { wordError, type WordScope } from "./words";

const panel = "w-[min(26rem,calc(100%-2rem))] max-h-[90dvh] overflow-auto rounded-2xl bg-popover p-5 text-sm text-popover-foreground shadow-xl ring-1 ring-foreground/10";
const close = <DialogClose aria-label="Close" className="ml-auto rounded-full p-1 text-muted-foreground hover:bg-muted"><IconX className="size-4" /></DialogClose>;

export function LanguagePicker({ choose, cancel }: { choose(language: DictationLanguage): Promise<void>; cancel(): void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const pick = async (language: DictationLanguage) => {
    setSaving(true);
    try { await choose(language); }
    catch (failure) { setError(message(failure)); setSaving(false); }
  };
  return <Dialog open onOpenChange={open => { if (!open && !saving) cancel(); }}>
    <DialogContent className={panel} finalFocus={false}>
      <div className="flex items-center gap-2">
        <IconMicrophone className="size-5 text-primary" />
        <DialogTitle className="text-base">Which language will you speak?</DialogTitle>
        {!saving && close}
      </div>
      <p className="mt-2 text-muted-foreground">Choose a language to start dictating. You can change it later in <strong className="font-medium text-foreground">Settings → General → Dictation</strong>.</p>
      <div className="my-4 grid grid-cols-2 gap-3">
        <Button type="button" size="lg" variant="outline" disabled={saving} onClick={() => void pick("sv")}>Svenska</Button>
        <Button type="button" size="lg" variant="outline" disabled={saving} onClick={() => void pick("en")}>English</Button>
      </div>
      <p className="text-xs text-muted-foreground">Your audio stays on this computer. TinyASR downloads about 35–41 MB the first time you use a language. Swedish uses KB-Whisper if Referat has installed it.</p>
      {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
    </DialogContent>
  </Dialog>;
}

export function ProjectWords({ scope, busy }: { scope: WordScope; busy: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const error = wordError(draft ?? "");
  return <>
    <Button type="button" variant="ghost" size="icon-sm" className="rounded-full text-muted-foreground" aria-label="Project words"
      title="Project words for dictation" disabled={busy} onMouseDown={event => event.preventDefault()} onClick={() => setDraft(read(scope.key))}>
      <IconBook2 />
    </Button>
    {draft !== null && <Dialog open onOpenChange={open => { if (!open) setDraft(null); }}>
      <DialogContent className={panel}>
        <div className="flex items-center gap-2">
          <IconBook2 className="size-5 text-primary" />
          <DialogTitle className="text-base">Project words</DialogTitle>{close}
        </div>
        <p className="my-2 text-muted-foreground">Help dictation recognize names in <strong className="font-medium wrap-anywhere text-foreground">{scope.name || "this project"}</strong>. Add one term per line. For recurring mistakes, put the correct name first, then an equals sign and the misheard words.</p>
        <p className="mb-2 text-xs text-muted-foreground">Example <code className="rounded bg-muted px-1 py-0.5">GitHub = git hub, gitt hab</code></p>
        <Textarea aria-label="Words and spellings" className="min-h-36 bg-background font-mono text-sm" maxLength={4000} spellCheck={false}
          placeholder={"TinyASR\nGitHub = git hub, gitt hab\nTypeScript = tajp skript"} value={draft} onChange={event => setDraft(event.target.value)} />
        {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
        <div className="mt-4 flex items-center justify-between gap-4">
          <span className="text-xs text-muted-foreground">Up to 30 terms, saved on this device for both languages.</span>
          <Button type="button" disabled={!!error} onClick={() => { write(scope.key, draft.trim()); setDraft(null); }}><IconCheck />Save words</Button>
        </div>
      </DialogContent>
    </Dialog>}
  </>;
}
