/** A group of settings and, for each key, its name and what it does. */
type Group = { title: string; keys: Record<string, [name: string, about: string]> };

export const GROUPS = {
  dictation: {
    title: "Dictation",
    keys: {
      "dictation.enabled": ["Microphone in the message field", "Press Ctrl+D to dictate. The sound stays on your computer. TinyASR downloads about 35–41 MB the first time you use a language. Use the book next to the microphone to add project words."],
      "dictation.language": ["Language you speak", ""],
      "dictation.swedish": ["Engine for Swedish", "KB-Whisper gets more words right. Small downloads 145 MB the first time. The one from Referat needs its dictation component and uses the graphics card where it can."],
    },
  },
  threads: {
    title: "Threads",
    keys: {
      "threads.defaultTrust": ["Permissions in new threads", ""],
      "threads.maxParallel": ["Threads at the same time", ""],
      "threads.followUp": ["Sending while an agent works", "What Send does while an agent works. Ctrl+Enter does the other."],
      "threads.freshAtPercent": ["Start a fresh session when the conversation is this full (%)", "0 turns it off."],
      "threads.stallMinutes": ["Call a thread stuck after (minutes)", "0 turns it off."],
      "threads.foldDoneAfterHours": ["Move to Earlier after (hours)", ""],
      "threads.awayMinutes": ["Minutes away before a project sums up", ""],
      "threads.projectTurns": ["Turns a project chat takes on its own", "After that it waits for you to write."],
      "threads.prepareCheckout": ["Prepare a working copy early", "A thread in a busy folder starts faster. Git may run the folder's own scripts before you send."],
    },
  },
  work: {
    title: "How the work is done",
    keys: {
      "roles.allowedProviders": ["Allowed providers", "Squad tries them in the order you choose them."],
      "workers.maxParallel": ["Workers at the same time", "Across all threads."],
      "gate.orchestrateOnly": ["The main agent leaves code changes to workers", "In threads set to Ask me."],
      "gate.planFirst": ["Approve the plan before anything is changed", "In threads set to Ask me."],
      "gate.workerQuestions": ["Workers may ask you", "When off, they choose something that can be undone and report it."],
      "roles.reviewerOtherProvider": ["Another provider reviews", ""],
      "gate.reviewRounds": ["Reviews before you are asked", ""],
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
      "window.glass": ["See-through window", "Windows 11 only."],
      "window.material": ["Window material", "Mica tints your wallpaper and stays smooth. Acrylic blurs what is behind and can lag while you move the window."],
      "media.attachmentMaxMb": ["Largest attachment (MB)", ""],
      "media.renderHosts": ["Websites visual replies may load from", "Websites a visual reply may load scripts, styles and fonts from. One host per line. Every load leaves this computer."],
    },
  },
  // Shown under Permissions.
  rules: {
    title: "Your own rules",
    keys: {
      "gate.confirmPatterns": ["Ask me before", "Commands that match one of these regular expressions, one per line."],
      "gate.workerRefusePatterns": ["Workers never run", "Workers may never run a command that matches one of these regular expressions. One per line."],
      "settings.agentLockedKeys": ["Settings agents cannot change", "Settings only you can change, never an agent. One key per line."],
    },
  },
  // Harness chooses these well by itself, so the page shows only the ones the user has changed.
  technical: {
    title: "Technical values",
    keys: {
      "agents.idleStopSeconds": ["Close an idle agent after (seconds)", "Seconds an agent may sit unused before Squad closes it to free memory. It starts again when needed."],
      "checks.tailLines": ["Check output an agent reads (lines)", "Lines of a check's output the agent reads. The full output is always saved."],
      "gate.followUpLimit": ["Reminders to finish", "How many times in a row Squad asks an agent to finish the work it left before the turn ends anyway."],
      "gate.questionWaitSeconds": ["Wait for your answer (seconds)", "Seconds an agent waits for your answer before it ends its turn. You can still answer later. Agents may give up on their own after about a minute."],
      "mcp.port": ["Local port", "The local port agents use to reach Squad. 0 picks a free one."],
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
      "updates.checkDelaySeconds": ["First update check after (seconds)", "Seconds after start before Squad looks for an update."],
      "updates.checkEveryHours": ["Check for updates every (hours)", "Hours between checks for an update. 0 checks once."],
      "updates.endpoint": ["Update address", "Where Squad looks for updates. Empty turns checks off."],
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
