import { cn, message } from "@/lib/utils";
import { read, write as save } from "./localDraft";
import { checksSaid, checkWords, needsWork } from "./checks";
import { IconChevronRight } from "@tabler/icons-react";
import { useRef, useState } from "react";
import { Confirm } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import type { ProjectGit } from "@/contracts/ProjectGit";
import type { ProjectPull } from "@/contracts/ProjectPull";
import type { GitViewProps as Props } from "./GitView";
import { WatchPull } from "./WatchPull";
import { useWhole } from "./earlierHistory";


type PullProps = Props & {
  data: ProjectGit;
  pull: ProjectPull;
  busy: boolean;
  loadIssue(n: number): void;
  merged(): void;
};

/** On a small screen it opens below the edge. */
const inView = (box: HTMLElement | null) => box?.scrollIntoView?.({ block: "nearest" });

const disclosureKey = (thread: string, repository: string, number: number) => `harness:review:${repository}:${number}:expanded:${thread}`;

/** Lets the next view of the thread's pull requests open on this one. */
export const expandPull = (thread: string, repository: string, number: number) => save(disclosureKey(thread, repository, number), "1");

export function Pull({ api, data, pull, view, src, busy, loadIssue, merged, send }: PullProps) {
  const { repository } = data;
  const { id } = view.meta;
  const { number, base, head } = pull;
  const reviewed = { number, base, head, repository };
  const key = "harness:review:" + repository + ":" + number;
  const version = head + ":" + base;
  const disclosure = disclosureKey(id, repository, number);
  const [expanded, setExpanded] = useState(() => read(disclosure) === "1");
  const [original, setOriginal] = useState(() => read(key + ":origin"));
  const staleDraft = Boolean(original && original !== version);
  const [last, setLast] = useState(() => read(key));
  const [draft, setDraft] = useState(() => read(key + ":draft"));
  const [compare, setCompare] = useState<string>();
  const [diff, setDiff] = useState<string>();
  const [pending, setPending] = useState("");
  const [asked, setAsked] = useState("");
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState("");
  const editor = useRef<HTMLTextAreaElement>(null);
  const prior = last || read(key + ":seen");
  const changed = Boolean(prior && prior !== version);
  /** What stands in the way of a merge. It also takes back a question that is already open. */
  const held = Boolean(pull.blocked || changed || staleDraft || pull.dependsOn);
  const local = data.branch === pull.branch && !pull.fork;
  useWhole(view.items, expanded && local && !pull.verification?.files);
  const files =
    pull.verification?.files ??
    (local
      ? view.items
          .flatMap((item) => (item.type === "turn" ? item.items : [item]))
          .flatMap((item) => (item.type === "agent" ? item.media.flatMap((group) => group.files) : []))
          .filter((file) => file.kind === "video" || file.kind === "image")
      : []);
  function write(text: string) {
    setDraft(text);
    save(key + ":draft", text);
    save(key + ":origin", text ? version : "");
    setOriginal(text ? version : "");
  }
  function comment(where: string) {
    if (pending || staleDraft) return;
    write([draft, head.slice(0, 8) + " · " + where + " "].filter(Boolean).join("\n"));
    editor.current?.focus();
  }
  async function act(action: string, fn: () => Promise<void>) {
    if (pending) return;
    setPending(action);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(message(e));
    } finally {
      setPending("");
    }
  }
  return (
    <details className="not-last:border-b py-1" open={expanded} onToggle={event => {
      if (event.target !== event.currentTarget) return;
      const next = event.currentTarget.open;
      setExpanded(next);
      save(disclosure, next ? "1" : "");
    }}>
      <summary
        className="flex cursor-pointer list-none items-baseline gap-2 py-3 [&::-webkit-details-marker]:hidden"
        onClick={() => {
          if (!read(key + ":seen")) save(key + ":seen", version);
        }}
      >
        <IconChevronRight className="size-3.5 shrink-0 self-center text-muted-foreground transition-transform [[open]>summary>&]:rotate-90" aria-hidden />
        <span className="min-w-0 flex-1"><strong className="font-medium">{pull.title}</strong> <span className="text-muted-foreground">#{number}</span></span>
        <span className={cn("shrink-0 text-xs text-muted-foreground", needsWork(pull) && "text-red-700 dark:text-red-300")}>
          {pull.dependsOn ? "After #" + pull.dependsOn : (pull.blocked ?? "Ready to merge")}
        </span>
      </summary>
      <section className="space-y-4 pb-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <code>
            {pull.branch} → {base} · {head.slice(0, 8)}
          </code>
          {pull.issues.map((n) => (
            <Button key={n} size="sm" variant="outline" onClick={() => loadIssue(n)}>
              Issue #{n}
            </Button>
          ))}
        </div>
        {changed && (
          <div role="status">
            Updated since {prior.slice(0, 8)} → {prior.slice(41)}. Earlier evidence is outdated.
            {last && last.slice(41) === base && api.gitCompare && (
              <Button
                variant="ghost"
                size="sm"
                disabled={Boolean(pending)}
                onClick={() =>
                  void act("compare", async () => setCompare(await api.gitCompare!(id, reviewed, last.slice(0, 40))))
                }
              >
                Changes since review
              </Button>
            )}
            {compare && <Patch text={compare} comment={comment} />}
          </div>
        )}
        {pull.blocked && pull.dependsOn && <p>{pull.blocked}</p>}
        <p className="whitespace-pre-wrap">{pull.body}</p>
        {pull.checks.length > 0 && (
          <ul aria-label="Checks" className="flex flex-wrap gap-x-4 gap-y-1">
            {pull.checks.map(checkWords).sort((a, b) => Number(b.failed ?? false) - Number(a.failed ?? false)).map(({ name, state, tone, failed }, i) => {
              return <li key={i} className="flex items-center gap-1.5"><span aria-hidden className={cn("size-2 shrink-0 rounded-full", tone)} />{name}<span className={failed ? "text-red-700 dark:text-red-300" : "text-muted-foreground"}>{state}</span></li>;
            })}
          </ul>
        )}
        {needsWork(pull) && (asked === version
          ? <p role="status">The agent has been asked to fix it.</p>
          : <Button size="sm" disabled={Boolean(pending || busy)} onClick={() => void act("fix", async () => {
            if (await send(`${pull.blocked} on ${repository} #${number} at ${head}. Find out why, fix it and push the fix to ${pull.branch}, within existing permissions.`)) setAsked(version);
          })}>Ask the agent to fix it</Button>)}
        {pull.verification && (
          <details>
            <summary>Local verification · {pull.verification.current ? head.slice(0, 8) : "outdated"}</summary>
            {pull.verification.claims.map((claim, index) => (
              <p key={index}>{claim}</p>
            ))}
          </details>
        )}
        {files.length > 0 && (
          <details>
            <summary>Local files ({files.length})</summary>
            {files.map((file, i) => (
              <div key={i} className="py-2">
                {file.kind === "video" ? (
                  <video className="max-h-64 max-w-full" controls preload="none" src={src(file.path)} />
                ) : (
                  <img
                    className="max-h-64 max-w-full"
                    loading="lazy"
                    src={src(file.path)}
                    alt={file.path.split(/[\\/]/).pop() || file.path}
                  />
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={(e) => {
                    const player = e.currentTarget.parentElement?.querySelector("video");
                    player?.pause();
                    comment(
                      (file.path.split(/[\\/]/).pop() || file.path) +
                        (player ? " @ " + player.currentTime.toFixed(2) + "s" : ""),
                    );
                  }}
                >
                  Comment on {file.path.split(/[\\/]/).pop() || file.path}
                </Button>
              </div>
            ))}
          </details>
        )}
        {api.gitDiff && (
          <details
            onToggle={(e) => {
              if (e.currentTarget.open && diff === undefined && !pending)
                void act("diff", async () => setDiff(await api.gitDiff!(id, reviewed)));
            }}
          >
            <summary>Diff</summary>
            {diff !== undefined && <Patch text={diff} comment={comment} />}
          </details>
        )}
        {(pull.verification ? !pull.verification.current : files.length > 0) && (
          <p className="text-xs text-foreground">
            The evidence here is from an earlier version.
          </p>
        )}
        {staleDraft && (
          <div role="status">
            Notes from {original.slice(0, 8)} → {original.slice(41)}.
            <Button size="sm" variant="outline" onClick={() => write(draft)}>
              Keep the notes
            </Button>
          </div>
        )}
        <textarea
          ref={editor}
          readOnly={staleDraft}
          aria-label="Local review draft"
          value={draft}
          disabled={Boolean(pending)}
          onChange={(e) => write(e.target.value)}
          placeholder="Review notes"
          rows={2}
          className="w-full rounded-lg border bg-transparent p-3"
        />
        {error && (
          <p role="alert" className="text-red-500">
            {error}
          </p>
        )}
        <footer className="flex flex-wrap items-center gap-2">
          {draft.trim() && !staleDraft && (
            <Button
              size="sm"
              variant="outline"
              disabled={Boolean(pending)}
              onClick={() =>
                void act("send", async () => {
                  if (
                    await send(
                      "Review " +
                        repository +
                        " #" +
                        number +
                        " at " +
                        head +
                        ". Apply explicit corrections, answer questions and verify affected work within existing permissions.\n" +
                        draft,
                    )
                  )
                    write("");
                })
              }
            >
              Send to agent
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={last === version || busy}
            onClick={() => {
              save(key, version);
              save(key + ":seen", version);
              setLast(version);
            }}
          >
            Mark reviewed
          </Button>
          {api.gitMerge && !merging && !held && (
            <Button
              size="sm"
              className="ml-auto"
              disabled={Boolean(pending || busy)}
              onClick={() => setMerging(true)}
            >
              Merge…
            </Button>
          )}
        </footer>
        {merging && !held && (
          <div ref={inView} role="group" aria-label="Confirm the merge" className="flex flex-wrap items-center gap-2 rounded-lg bg-foreground/[0.05] px-3 py-2.5">
            <p className="min-w-0 flex-1 basis-48"><span className="font-medium">Merge #{number} into {base}?</span><span className="text-muted-foreground">{checksSaid(pull.checks)}</span></p>
            <div className="ml-auto flex gap-2">
              <Confirm size="sm" variant="default" busy={Boolean(pending)} label={pending === "merge" ? "Merging…" : "Merge"} name={`Merge into ${base}`} onNo={() => setMerging(false)}
                onYes={() => void act("merge", async () => { await api.gitMerge!(id, reviewed); merged(); })} />
            </div>
          </div>
        )}
        <WatchPull api={api} thread={id} repository={repository} number={number} />
      </section>
    </details>
  );
}

function Patch({ text, comment }: { text: string; comment(where: string): void }) {
  let path = "";
  let old = 0;
  let next = 0;
  return (
    <div className="max-h-80 overflow-auto rounded-md bg-muted p-2 font-mono text-xs">
      {text.split("\n").map((line, i) => {
        if (line.startsWith("diff --git ")) {
          path = line.split(" b/").at(-1) ?? "";
          next = old = 0;
        }
        const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
        if (match) {
          old = Number(match[1]);
          next = Number(match[2]);
        }
        const location = path + ":" + (line.startsWith("-") ? old + " (removed)" : next);
        const code = path && (next || old) && /^[ +\-]/.test(line);
        if (code && !line.startsWith("-")) next++;
        if (code && !line.startsWith("+")) old++;
        return code ? (
          <button
            type="button"
            className="block min-w-full text-left whitespace-pre hover:bg-foreground/10"
            key={i}
            onClick={() => comment(location)}
            title={"Comment on " + location}
          >
            {line}
          </button>
        ) : (
          <div className="whitespace-pre" key={i}>
            {line}
          </div>
        );
      })}
    </div>
  );
}
