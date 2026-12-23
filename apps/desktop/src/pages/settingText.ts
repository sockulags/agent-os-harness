import type { SettingOption } from "../contracts/SettingOption";
import { providerName, settingWords } from "@/lib/utils";
import { TRUST_LABEL } from "./trust";

/** The words around each setting. What a setting can hold comes from the core. */

/** `roles.builder.provider` reads as Builder · Provider under the Roles heading. */
export function settingLabel(key: string): string {
  if (key === "agentOs") return "Agent OS source";
  const parts = key.split(".");
  return (parts.length > 1 ? parts.slice(1) : parts).map(settingWords).join(" · ");
}

/** `"a"` reads as a, and a missing value as unset. */
export function shown(json: string | null): string {
  if (json === null || json === "null") return "unset";
  return json.startsWith('"') ? (JSON.parse(json) as string) : json;
}

const ABOUT: Record<string, string> = {
  "agents.idleStopSeconds": "Seconds an agent may sit unused before Harness closes it to free memory. It starts again when needed.",
  "checks.commands": "Commands agents can run to check a project, by name. For example {\"test\": \"pnpm test\"}.",
  "checks.tailLines": "Lines of a check's output the agent reads. The full output is always saved.",
  "gate.confirmPatterns": "Auto asks you before it runs a command that matches one of these regular expressions. One per line.",
  "gate.followUpLimit": "How many times in a row Harness asks an agent to finish the work it left before the turn ends anyway.",
  "gate.orchestrateOnly": "The main agent leaves code changes to workers. Applies when trust is Ask me.",
  "gate.planFirst": "Workers wait until you approve the plan, except those that only read. Applies when trust is Ask me.",
  "gate.questionWaitSeconds": "Seconds an agent waits for your answer before it ends its turn. You can still answer later. Agents may give up on their own after about a minute.",
  "gate.reviewRounds": "Reviews in a row that may send work back before the thread stops and waits for you.",
  "gate.workerQuestions": "Workers may ask you questions. When off, they choose something that can be undone and report it.",
  "gate.workerRefusePatterns": "Workers may never run a command that matches one of these regular expressions. One per line.",
  "mcpServers": "Extra tool servers for agents, as JSON. Each needs a name, a command or url, and who gets it in \"to\".",
  "mcp.port": "The local port agents use to reach Harness. 0 picks a free one.",
  "media.attachmentMaxMb": "The largest file you can attach to a message.",
  "media.fileExtensions": "File types shown as a row when a message names one. One per line, without the dot.",
  "media.folderLimit": "The most images a thread lists from one folder.",
  "media.pasteAsFileLines": "Pasted text with at least this many lines is sent as a file.",
  "media.renderHosts": "Websites a visual reply may load scripts, styles and fonts from. One host per line. Every load leaves this computer.",
  "media.renderMaxHeight": "The tallest a visual reply may be, in pixels.",
  "media.renderMaxKb": "The largest a visual reply may be.",
  "media.tableRows": "The most rows shown from a CSV or TSV file.",
  "media.thumbnails": "Images shown in a row before the rest become a count.",
  "probe.cancelTimeoutSeconds": "A provider test fails when a reply takes longer than this to stop.",
  "probe.firstOutputSeconds": "How long a provider test waits for a reply to begin before it tries to stop it.",
  "probe.models": "The model each provider is tested with, as JSON. For example {\"claude\": \"model-id\"}. Leave out a provider to use its default.",
  "probe.turnTimeoutSeconds": "The longest a provider test waits for one reply.",
  "projectServers": "Tool servers from project files that you have approved.",
  "resources.sampleSeconds": "Seconds between updates on the System page.",
  "roles.allowedProviders": "Which providers may be used. The order you choose them in is the order Harness tries them.",
  "roles.reserveModels": "Models a worker may switch to when its usage limit is reached, as JSON. For example {\"builder\": {\"provider\": \"codex\", \"model\": \"model-id\"}}.",
  "roles.reviewerOtherProvider": "Work is reviewed by a different provider than the one that built it.",
  "settings.agentLockedKeys": "Settings only you can change, never an agent. One key per line.",
  "threads.checkoutWorkers": "How many files Git writes at once when it makes a working copy. 0 uses every processor core.",
  "threads.defaultTrust": "What a new thread starts with. Ask me asks before every change, Auto follows Settings → Permissions, and Full skips confirmations.",
  "threads.failureWarningCount": "Warn when the same step fails this many times in a row. 0 turns it off.",
  "threads.foldDoneAfterHours": "Hours before a quiet thread moves to Earlier in the thread list.",
  "threads.followUp": "What Send does while an agent works. Ctrl+Enter does the other.",
  "threads.freshAtPercent": "When the conversation fills this much of the agent's memory, your next message continues in a fresh session. 0 turns it off.",
  "threads.handoverChars": "The most characters of a thread a new agent reads when it takes over.",
  "threads.handoverMessages": "The most messages a new agent reads when it takes over.",
  "threads.historyPageSize": "Entries loaded at a time when you scroll back in a thread.",
  "threads.liveRefreshMs": "Milliseconds between updates of the text an agent is writing.",
  "threads.maxParallel": "Active threads, including background work. Saving rechecks the queue immediately. A busy checkout still has to be released.",
  "threads.notifyButtons": "A notification shows answer buttons for a question with at most this many options.",
  "threads.prepareCheckout": "Prepare a working copy as soon as you choose a busy project, so the thread starts faster. This may run the project's Git checkout hooks before you send.",
  "threads.stallMinutes": "Minutes without progress before a thread is shown as stuck. 0 turns it off.",
  "updates.checkDelaySeconds": "Seconds after start before Harness looks for an update.",
  "updates.checkEveryHours": "Hours between checks for an update. 0 checks once.",
  "updates.endpoint": "Where Harness looks for updates. Empty turns checks off.",
  "window.glass": "A see-through window on Windows 11.",
  "window.material": "Mica tints your wallpaper and stays smooth. Acrylic blurs what is behind and can lag while you move the window.",
  "workers.keepWorktrees": "Keep workers' working copies after the work is done.",
  "workers.maxParallel": "Harness workers across all threads. Project limits still apply. Changes take effect without restarting or stopping active workers.",
  "workers.waitSeconds": "The longest an agent waits for its workers at a time before it checks on them.",
};

const ROLES: Record<string, string> = {
  reader: "Reads and explores without changing files.",
  builder: "Makes the changes.",
  verifier: "Checks that the changes work.",
  reviewer: "Reviews the finished changes.",
  judge: "Decides between alternatives.",
};

export function settingAbout(key: string): string | undefined {
  const [section, role = "", part] = key.split(".");
  if (section === "roles" && part === "provider") return ROLES[role];
  return ABOUT[key];
}

/** What an unset value means. */
export function unsetWords(key: string): string {
  if (key.startsWith("roles.") && key.endsWith(".provider")) return "Same as the main agent";
  if (key.endsWith(".model") || key.startsWith("probe.models.")) return "Provider's default";
  return "Not set";
}

const VALUES: Record<string, Record<string, string>> = {
  "threads.defaultTrust": TRUST_LABEL,
  "threads.followUp": { steer: "Reaches the agent now", queue: "Waits for the next turn" },
};

export function optionLabel(key: string, option: SettingOption): string {
  if (option.name) return option.name;
  const known = VALUES[key]?.[option.value];
  if (known) return known;
  return key.startsWith("roles.") ? providerName(option.value) : settingWords(option.value);
}
