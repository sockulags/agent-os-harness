import { message as plainMessage } from "@/lib/utils";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export type GeminiLogin = (signIn: boolean) => Promise<string>;

export function GeminiAccount({ run, disabled, agent }: { run: GeminiLogin; disabled: boolean; agent?: string | null }) {
  const [action, setAction] = useState<"signIn" | "check" | null>(null);
  const [message, setMessage] = useState("");
  const busy = action !== null || disabled;
  const start = async (signIn: boolean) => {
    if (busy) return;
    setAction(signIn ? "signIn" : "check");
    setMessage("");
    try {
      setMessage(await run(signIn));
    } catch (error) {
      setMessage(plainMessage(error));
    } finally {
      setAction(null);
    }
  };
  return (
    <div className="flex flex-col gap-1.5 text-sm" role="group" aria-label="Antigravity account">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-xs text-muted-foreground">{agent ?? "Antigravity CLI"}</span>
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void start(false)}>
          {action === "check" ? "Checking…" : "Check sign-in"}
        </Button>
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void start(true)}>
          {action === "signIn" ? "Waiting for Google…" : "Sign in with Google"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Needs agy 1.5.28 or newer. Checking sign-in uses none of your usage limit; a connection test does.
      </p>
      <p role="status" className="text-xs empty:hidden">{message}</p>
    </div>
  );
}
