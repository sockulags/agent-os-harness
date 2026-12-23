import type { Api } from "@/api";

/** A backup in the browser preview. `?fresh` imports into a computer without data of its own. */
export const sampleBackup: Pick<Api, "backup"> = {
  backup: {
    check: async () => ({
      unsaved: [{ title: "Fix the address form", path: "C:\\Users\\you\\.harness\\thread-worktrees\\thread-18f0a073c0fc01" }],
      loose: [{ title: "Plan the holiday", path: "C:\\Users\\you\\.harness\\scratch\\t20261214091500-1a2b3c4d" }],
    }),
    save: async () => ({
      path: "D:\\Backups\\harness-backup-2026-12-20.zip", bytes: 184_000_000, conversations: 42,
      skipped: ["The conversation “Old test”: line 12 cannot be read: expected value at line 1 column 1."],
    }),
    open: async () => {
      const fresh = new URLSearchParams(window.location.search).has("fresh");
      return {
        file: "D:\\Backups\\harness-backup-2026-12-20.zip",
        createdAt: "2026-12-20T09:30:00.000Z",
        harnessVersion: "0.4.0",
        newConversations: 38,
        keptConversations: fresh ? 0 : 4,
        missingFolders: ["C:\\code\\my-store", "C:\\code\\webshop"],
        loweredTrust: 3,
        settings: fresh ? "new" : "different",
        guarded: [
          { key: "gate.permissions", here: "not set", backup: "githubIssues: allow\ndelete: deny" },
          { key: "mcpServers", here: "none", backup: "mail: node C:\\tools\\mail.js with MAIL_TOKEN, for main" },
        ],
        approvedProjects: 1,
        preferences: fresh ? "new" : "different",
        preferencesText: "Write short sentences.\nAsk before you add a dependency.",
        schedules: { new: ["Read the open issues and suggest what to do today"], different: fresh ? [] : ["Update dependencies"] },
        skills: { new: ["release-notes", "sql-review"], different: fresh ? [] : ["proof"] },
      };
    },
    import: async () => ({
      conversations: 38,
      oldFiles: "C:\\Users\\you\\.harness\\before-import\\2026-12-20T10-12-44-031Z",
      notes: [],
    }),
    cancel: async () => undefined,
  },
};
