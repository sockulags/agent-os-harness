import { useEffect, useState } from "react";
import { IconArrowRight, IconSparkles } from "@tabler/icons-react";
import type { Api } from "@/api";
import type { MainAgentChoice } from "@/contracts/MainAgentChoice";
import type { ThreadMeta } from "@/contracts/ThreadMeta";
import type { Trust } from "@/contracts/Trust";
import { message, providerName } from "@/lib/utils";
import { refreshQueue } from "@/threadRefresh";
import { requestText, response } from "./agent";
import type { Library } from "./library";
import { identifier, type Draft } from "./model";

export interface Connection {
  api: Api;
  choices: MainAgentChoice[];
  trust: Trust;
  thread?: ThreadMeta;
  openThread(id: string): void;
  refresh(): void;
}

type Props = Connection & { library: Library; draft: Draft };

export function AgentBar({ api, choices, trust, thread, openThread, refresh, draft, library }: Props) {
  const { id, pending, content } = draft;
  const [instruction, setInstruction] = useState("");
  const [target, setTarget] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState("");
  const [status, setStatus] = useState("");
  const agents = choices.filter(c => c.installed && c.available);
  const current = thread && !thread.archived ? thread : undefined;
  const destination = target || (current ? "current" : agents[0]?.provider);
  const useCurrent = current && destination === "current";
  const provider = agents.find(c => c.provider === destination);
  const ready = !!useCurrent || !!provider;

  useEffect(() => {
    if (!pending) return;
    const { token, thread } = pending;
    const load = refreshQueue(() => api.threadView(thread), view => {
      if (view.meta.id !== thread || library.get(id)?.pending?.token !== token) return;
      const proposal = response(view.items, content.kind, token);
      if (proposal) {
        library.patch(id, { proposal, pending: undefined });
        return;
      }
      setStatus(view.turnRunning || view.queued.length ? "Waiting for the agent…"
        : "No matching document yet. Check the thread for questions or a different reply.");
    }, failure => setStatus(message(failure)));
    const stop = api.onThreadChanged(changed => { if (changed === thread) load(); });
    const resume = api.onReconnect?.(load);
    load();
    return () => { load.cancel(); stop(); resume?.(); };
  }, [api, library, pending, id, content.kind]);

  async function send() {
    if (sending || pending || !instruction.trim() || !ready) return;
    const token = identifier();
    const text = requestText(content, token, instruction.trim());
    setSending(true);
    setProblem("");
    setStatus("");
    try {
      let thread: string;
      if (useCurrent) {
        thread = current.id;
        await api.sendMessage(thread, text, []);
      } else {
        thread = await api.startThread(provider!.provider, null, text, {
          model: null, thoughtLevel: provider!.reasoning, trust,
        });
      }
      library.patch(id, { pending: { thread, token } });
      setInstruction("");
      refresh();
    } catch (failure) {
      setProblem(message(failure));
    } finally {
      setSending(false);
    }
  }

  return <div className="studio-agent">
    {problem && <p role="alert" className="text-destructive">{problem}</p>}
    {pending ? <div className="flex flex-wrap items-center gap-2">
      <IconSparkles className="size-4" />
      <span className="flex-1" role="status">{status || "Looking for the reply…"}</span>
      <button onClick={() => openThread(pending.thread)}>Open thread</button>
      <button title="Keep the reply in the thread only" onClick={() => library.patch(id, { pending: undefined })}>Dismiss</button>
    </div> : <form onSubmit={event => { event.preventDefault(); void send(); }}>
      <IconSparkles className="size-5 shrink-0 text-primary" />
      <input aria-label="Ask the agent" disabled={!ready || sending} value={instruction}
        onChange={event => setInstruction(event.target.value)}
        placeholder={ready ? "Ask your agent to write or revise…" : "Connect an agent in Settings"} />
      <select onChange={e => setTarget(e.target.value)} aria-label="Send draft to" value={destination ?? ""} disabled={sending || !ready}
        title={useCurrent ? "Send the full draft to " + current.title : "Send the full draft in a new thread"}>
        {current && <option value="current">This thread · {current.title}</option>}
        {agents.map(agent => <option key={agent.provider} value={agent.provider}>New · {providerName(agent.provider)}</option>)}
      </select>
      <button className="primary" aria-label="Send draft and instructions" title="Send draft and instructions"
        disabled={!ready || sending || !instruction.trim()}><IconArrowRight /></button>
    </form>}
  </div>;
}
