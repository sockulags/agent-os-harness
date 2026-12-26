import { IconGitMerge } from "@tabler/icons-react";
import { useEffect, useState } from "react";

import { Confirm } from "@/components/confirm";
import { Button } from "@/components/ui/button";
import type { ChangeList } from "@/contracts/ChangeList";
import type { ProjectGit } from "@/contracts/ProjectGit";
import type { ReviewedPull } from "@/contracts/ReviewedPull";
import { message } from "@/lib/utils";
import { checksSaid } from "./checks";
import { recordMerge } from "./mergeHistory";
import { PULL_MESSAGE, PUSH_MESSAGE } from "./reviewDraft";

export interface MergeApi {
  gitProject?(id: string): Promise<ProjectGit>;
  gitMerge?(id: string, pull: ReviewedPull): Promise<void>;
}

/** The last step of a review: exactly what the user has looked at goes in, or the agent gets it there. */
export function ReviewMerge({ api, id, list, unread, comments, busy, ask, onMerged }: {
  api: MergeApi; id: string; list: ChangeList; unread: number; comments: number; busy: boolean;
  ask(text: string): Promise<void>; onMerged(): void;
}) {
  const [git, setGit] = useState<ProjectGit | null>();
  const [working, setWorking] = useState(false);
  /** The version that the open question is about. Another one is asked about again. */
  const [asking, setAsking] = useState("");
  const [error, setError] = useState("");
  const [merged, setMerged] = useState("");
  useEffect(() => {
    if (!api.gitProject || busy) return;
    let active = true;
    // Without GitHub there is nothing to merge here. The Git view says why.
    api.gitProject(id).then((data) => { if (active) setGit(data); }, () => { if (active) setGit(null); });
    return () => { active = false; };
  }, [api, id, busy, list]);

  if (merged) return <p role="status" className="text-sm text-emerald-800 dark:text-emerald-300">{merged}</p>;
  if (!git || busy) return null;
  const pull = git.pulls.find((row) => !row.fork && (row.head === list.head || (git.branch !== "" && row.branch === git.branch)));
  const latest = pull?.head === list.head && !list.uncommitted;
  const act = async (run: () => Promise<void>) => {
    setWorking(true);
    setError("");
    try {
      await run();
    } catch (failure) {
      setError(message(failure));
    } finally {
      setWorking(false);
    }
  };
  const hold = comments > 0 ? "Send or remove your comments first." : !list.whole ? "More files have changed than you can see here. Merge on GitHub instead." : pull && latest ? pull.blocked ?? (pull.dependsOn ? `Merge #${pull.dependsOn} first.` : null) : null;
  if (pull && asking === pull.head && latest && !hold && api.gitMerge) return (
    <div role="group" aria-label="Confirm the merge" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
      <p className="min-w-0 flex-1 basis-52"><span className="font-medium">Merge #{pull.number} into {pull.base}?</span><span className="text-muted-foreground">{checksSaid(pull.checks)}{unread > 0 && ` You have not read ${unread} ${unread === 1 ? "file" : "files"}.`}</span></p>
      <div className="flex gap-2">
        <Confirm size="sm" variant="default" busy={working} label={working ? "Merging…" : "Merge"} name={`Merge into ${pull.base}`} onNo={() => { setAsking(""); setError(""); }} onYes={() => void act(async () => {
          const { number, base, head } = pull;
          await api.gitMerge!(id, { repository: git.repository, number, base, head });
          recordMerge(git.repository, pull);
          setMerged(`#${number} is merged into ${base}.`);
          onMerged();
        })} />
      </div>
      {error && <p role="alert" className="basis-full text-destructive">{error}</p>}
    </div>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
      <span className="min-w-0 flex-1 basis-52">
        {pull ? `Pull request #${pull.number}${latest ? "" : " does not have the latest changes"}. ` : "No pull request yet. "}
        {hold ?? (unread > 0 && `You have not read ${unread} ${unread === 1 ? "file" : "files"}.`)}
      </span>
      {!pull ? <Button size="sm" variant="outline" disabled={working || comments > 0} onClick={() => void act(() => ask(PULL_MESSAGE))}>Ask for a pull request</Button>
        : !latest ? <Button size="sm" variant="outline" disabled={working || comments > 0} onClick={() => void act(() => ask(PUSH_MESSAGE))}>Ask the agent to push</Button>
          : api.gitMerge && (
            <Button size="sm" disabled={working || Boolean(hold)} onClick={() => setAsking(pull.head)}><IconGitMerge />Merge…</Button>
          )}
      {error && <p role="alert" className="basis-full text-destructive">{error}</p>}
    </div>
  );
}
