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
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setAction(null);
    }
  };
  return (
    <div className="flex flex-col gap-2 text-sm" role="group" aria-label="Antigravity account">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="mr-auto">{agent ?? "Antigravity CLI"}</strong>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void start(false)}>
          {action === "check" ? "Checking…" : "Check sign-in"}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void start(true)}>
          {action === "signIn" ? "Waiting for Google…" : "Sign in with Google"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Work needs agy 1.5.26+ for HTTP MCP. Sign-in controls need 1.5.28+. On older versions run <code>agy</code> in a terminal.
        Checking sign-in uses no model quota. Probe sends model prompts and uses quota.
      </p>
      <p role="status" className="text-xs empty:hidden">{message}</p>
    </div>
  );
}
