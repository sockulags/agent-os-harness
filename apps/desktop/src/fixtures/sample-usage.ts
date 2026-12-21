import type { ProviderUsage } from "../contracts/ProviderUsage";

const now = () => Math.floor(Date.now() / 1000);

/** What the preview's accounts report: Claude near its five-hour limit, Codex with credits left. */
export function sampleUsage(provider: string): ProviderUsage {
  const at = now();
  switch (provider) {
    case "claude":
      return {
        provider, supported: true, problem: null, readAt: at,
        account: {
          plan: "max", checkedAt: at, creditBalance: null, creditsUsed: null, billed: null,
          extraSpend: { currency: "USD", amount: "12.40" },
          windows: [
            { scope: null, minutes: 300, usedPercent: 78, resetsAt: at + 2 * 3600 + 14 * 60 },
            { scope: null, minutes: 10080, usedPercent: 41, resetsAt: at + 3 * 86400 },
            { scope: "Opus", minutes: 10080, usedPercent: 63, resetsAt: at + 3 * 86400 },
            { scope: "Sonnet", minutes: 10080, usedPercent: 12, resetsAt: at + 3 * 86400 },
          ],
        },
      };
    case "codex":
      return {
        provider, supported: true, problem: null, readAt: at,
        account: {
          plan: "pro", checkedAt: at, creditBalance: "4.50", creditsUsed: null, extraSpend: null, billed: null,
          windows: [
            { scope: null, minutes: 300, usedPercent: 9, resetsAt: at + 4 * 3600 },
            { scope: null, minutes: 10080, usedPercent: 93, resetsAt: at + 26 * 3600 },
          ],
        },
      };
    default:
      return { provider, supported: false, account: null, problem: "This provider does not report account usage.", readAt: at };
  }
}
