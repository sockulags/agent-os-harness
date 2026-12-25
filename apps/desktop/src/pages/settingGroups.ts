/** A group of settings and, for each key, its name and what it does. */
type Group = { title: string; keys: Record<string, [name: string, about: string]> };

export const GROUPS = {
  threads: {
    title: "Threads",
    keys: {
      "threads.defaultTrust": ["Trust in new threads", "What a new thread starts with. Ask me asks before every change, Auto follows Settings → Permissions, and Full skips confirmations."],
      "threads.maxParallel": ["Threads at the same time", "Active threads, including background work. A change applies at once. Two threads still cannot work in the same project folder at the same time."],
      "threads.followUp": ["Sending while an agent works", "What Send does while an agent works. Ctrl+Enter does the other."],
      "threads.freshAtPercent": ["Start fresh when memory is this full (%)", "When the conversation fills this much of the agent's memory, your next message continues in a fresh session. 0 turns it off."],
      "threads.stallMinutes": ["Call a thread stuck after (minutes)", "Minutes without progress before a thread is shown as stuck. 0 turns it off."],
      "threads.foldDoneAfterHours": ["Move to Earlier after (hours)", "Hours before a quiet thread moves to Earlier in the thread list."],
      "threads.awayMinutes": ["Minutes away before a project sums up", "How long you must be away from a project's chat before it shows one summary of what happened in its threads."],
      "threads.projectTurns": ["Turns a project chat takes on its own", "How many times news from threads may wake a project's chat before it waits for you to write."],
      "threads.prepareCheckout": ["Prepare a working copy early", "Prepare a working copy as soon as you choose a busy folder, so the thread starts faster. Git may then run the project's own scripts (post-checkout hooks) before you send."],
    },
  },
  work: {
    title: "How the work is done",
    keys: {
      "roles.allowedProviders": ["Allowed providers", "Which providers may be used. The order you choose them in is the order Harness tries them."],
      "workers.maxParallel": ["Workers at the same time", "Harness workers across all threads. Project limits still apply. Changes take effect without restarting or stopping active workers."],
      "gate.orchestrateOnly": ["Main agent only leads", "The main agent leaves code changes to workers. Applies when trust is Ask me."],
      "gate.planFirst": ["Approve the plan first", "Workers wait until you approve the plan, except those that only read. Applies when trust is Ask me."],
      "gate.workerQuestions": ["Workers may ask you", "Workers may ask you questions. When off, they choose something that can be undone and report it."],
      "roles.reviewerOtherProvider": ["Another provider reviews", "Work is reviewed by a different provider than the one that built it."],
      "gate.reviewRounds": ["Reviews before you are asked", "Reviews in a row that may send work back before the thread stops and waits for you."],
      "roles.reserveModels": ["Reserve models", "Models a worker may switch to when its usage limit is reached, as JSON. For example {\"builder\": {\"provider\": \"codex\", \"model\": \"model-id\"}}."],
    },
  },
  tools: {
    title: "Checks and tools",
    keys: {
      "checks.commands": ["Check commands", "Commands agents can run to check a folder’s work, by name. For example {\"test\": \"pnpm test\"}."],
      "mcpServers": ["MCP servers", "Programs that give agents more tools, as JSON. Each needs a name, a command or url, and who gets it in \"to\"."],
      "projectServers": ["Approved MCP servers in folders", "MCP servers from project files that you have approved."],
    },
  },
  window: {
    title: "Window and files",
    keys: {
      "window.glass": ["See-through window", "A see-through window on Windows 11."],
      "window.material": ["Window material", "Mica tints your wallpaper and stays smooth. Acrylic blurs what is behind and can lag while you move the window."],
      "media.attachmentMaxMb": ["Largest attachment (MB)", "The largest file you can attach to a message."],
      "media.renderHosts": ["Websites visual replies may load from", "Websites a visual reply may load scripts, styles and fonts from. One host per line. Every load leaves this computer."],
    },
  },
  // Shown under Permissions.
  rules: {
    title: "Your own rules",
    keys: {
      "gate.confirmPatterns": ["Ask me before", "Auto asks you before it runs a command that matches one of these regular expressions. One per line."],
      "gate.workerRefusePatterns": ["Workers never run", "Workers may never run a command that matches one of these regular expressions. One per line."],
      "settings.agentLockedKeys": ["Settings agents cannot change", "Settings only you can change, never an agent. One key per line."],
    },
  },
  // Harness chooses these well by itself, so the page shows only the ones the user has changed.
  technical: {
    title: "Technical values",
    keys: {
      "agents.idleStopSeconds": ["Close an idle agent after (seconds)", "Seconds an agent may sit unused before Harness closes it to free memory. It starts again when needed."],
      "checks.tailLines": ["Check output an agent reads (lines)", "Lines of a check's output the agent reads. The full output is always saved."],
      "gate.followUpLimit": ["Reminders to finish", "How many times in a row Harness asks an agent to finish the work it left before the turn ends anyway."],
      "gate.questionWaitSeconds": ["Wait for your answer (seconds)", "Seconds an agent waits for your answer before it ends its turn. You can still answer later. Agents may give up on their own after about a minute."],
      "mcp.port": ["Local port", "The local port agents use to reach Harness. 0 picks a free one."],
      "media.fileExtensions": ["File types shown", "File types shown as a row when a message names one. One per line, without the dot."],
      "media.folderLimit": ["Images from one folder", "The most images a thread lists from one folder."],
      "media.pasteAsFileLines": ["Pasted lines before it becomes a file", "Pasted text with at least this many lines is sent as a file."],
      "media.renderMaxHeight": ["Tallest visual reply (pixels)", "The tallest a visual reply may be, in pixels."],
      "media.renderMaxKb": ["Largest visual reply (KB)", "The largest a visual reply may be."],
      "media.tableRows": ["Table rows", "The most rows shown from a CSV or TSV file."],
      "media.thumbnails": ["Images in a row", "Images shown in a row before the rest become a count."],
      "probe.cancelTimeoutSeconds": ["Test: time to stop (seconds)", "A provider test fails when a reply takes longer than this to stop."],
      "probe.firstOutputSeconds": ["Test: time to the first words (seconds)", "How long a provider test waits for a reply to begin before it tries to stop it."],
      "probe.models": ["Test: models", "The model each provider is tested with, as JSON. For example {\"claude\": \"model-id\"}. Leave out a provider to use its default."],
      "probe.turnTimeoutSeconds": ["Test: time for a reply (seconds)", "The longest a provider test waits for one reply."],
      "resources.sampleSeconds": ["Update the System page every (seconds)", "Seconds between updates on the System page."],
      "threads.checkoutWorkers": ["Files Git writes at once", "How many files Git writes at once when it makes a working copy. 0 uses every processor core."],
      "threads.failureWarningCount": ["Failures before a warning", "Warn when the same step fails this many times in a row. 0 turns it off."],
      "threads.handoverChars": ["Handover length (characters)", "The most characters of a thread a new agent reads when it takes over."],
      "threads.handoverMessages": ["Handover length (messages)", "The most messages a new agent reads when it takes over."],
      "threads.historyPageSize": ["Entries loaded at a time", "Entries loaded at a time when you scroll back in a thread."],
      "threads.liveRefreshMs": ["Update live text every (ms)", "Milliseconds between updates of the text an agent is writing."],
      "threads.notifyButtons": ["Answer buttons on a notification", "A notification shows answer buttons for a question with at most this many options."],
      "updates.checkDelaySeconds": ["First update check after (seconds)", "Seconds after start before Harness looks for an update."],
      "updates.checkEveryHours": ["Check for updates every (hours)", "Hours between checks for an update. 0 checks once."],
      "updates.endpoint": ["Update address", "Where Harness looks for updates. Empty turns checks off."],
      "workers.keepWorktrees": ["Keep workers' working copies", "Keep workers' working copies after the work is done."],
      "workers.waitSeconds": ["Wait for workers (seconds)", "The longest an agent waits for its workers at a time before it checks on them."],
    },
  },
} satisfies Record<string, Group>;
export type GroupId = keyof typeof GROUPS;

const PLACE = new Map((Object.keys(GROUPS) as GroupId[]).flatMap((id) =>
  Object.entries((GROUPS[id] as Group).keys).map(([key, [name, about]], at) => [key, { id, name, about, at }] as const)));

/** Where a key belongs. Its last part may name one of several: `checks.commands.test`. */
export function place(key: string) {
  const exact = PLACE.get(key);
  if (exact) return { ...exact, part: null };
  const [section, name, ...rest] = key.split(".");
  if (section === "roles") return { id: "work" as const, name: null, about: undefined, at: 100, part: null };
  const parent = PLACE.get(`${section}.${name}`);
  return parent && rest.length ? { ...parent, about: undefined, part: rest.join(".") } : null;
}
