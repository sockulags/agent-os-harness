import { expect, it } from "vitest";

import { plain } from "./lib/plain";
import { message } from "./lib/utils";

const again = "Then try again.";

// The texts on the left are what the system, git, gh, npm and the agents really answer.
it.each([
  // The words are the system's own, so only the code may decide.
  ["could not open C:\\code\\app: Åtkomst nekad. (os error 5)", /^Could not open C:\\code\\app\. Harness is not allowed to open or change it\./],
  ["could not write /home/a/x.json: No space left on device (os error 28)", /^Could not write \/home\/a\/x\.json\. The disk is full\. Free some space\./],
  ["C:\\Users\\a\\.harness\\threads\\t1\\ledger.jsonl: Det går inte att komma åt filen eftersom den används. (os error 32)", /ledger\.jsonl cannot be used\. Another program is using it\. Close that program\./],
  ["Der Datenträger ist voll. (os error 112)", /^The disk is full\./],
  ["Port 47600 on this computer is not free: Only one usage of each socket address is normally permitted. (os error 10048)", /^Port 47600 on this computer is not free\. Another program already uses it\./],
  ["could not run git: program not found", /^Git is not installed, or Harness cannot find it\. Install it from git-scm\.com\. Restart Harness/],
  ["could not run git: No such file or directory (os error 2)", /^Git is not installed/],
  ["could not run gh: program not found", /^GitHub CLI is not installed/],
  ["could not run npm: program not found", /^npm is not installed.*nodejs\.org/],
  ["could not start `claude-code-acp`: program not found", /^claude-code-acp is not installed.*Settings → Providers/],
  ["git -C x rev-parse --show-toplevel failed: fatal: not a git repository (or any of the parent directories): .git", /^This folder is not a Git repository\. Choose/],
  ["git worktree add --detach ../e2 HEAD failed: fatal: invalid reference: HEAD", /^This repository has no commits yet\. Make the first commit\./],
  ["git add f failed: fatal: Unable to create 'C:/code/app/.git/index.lock': File exists.\n\nAnother git process seems to be running in this repository", /^Another Git program is working in this folder.*delete C:\/code\/app\/\.git\/index\.lock\.$/],
  ["fatal: detected dubious ownership in repository at 'D:/code/app'", /safe\.directory "D:\/code\/app"/],
  ["git ls-remote failed: fatal: unable to access 'https://github.com/a/b.git/': Could not resolve host: github.com", /^Could not reach github\.com\. Check the internet connection\. Then try again\.$/],
  ["fatal: could not read Username for 'https://github.com': terminal prompts disabled", /^Git is not signed in to github\.com\. Sign in with gh auth login/],
  ["git clone --quiet --branch nope https://github.com/a/b.git . failed: warning: Could not find remote branch nope to clone.\nfatal: Remote branch nope not found in upstream origin", /^The repository has no branch or tag named nope\./],
  ["To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.", /^GitHub CLI is not signed in\. Run gh auth login/],
  ["error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com", /^Could not reach .*Check the internet connection/],
  ["GraphQL: Could not resolve to a PullRequest with the number of 999. (repository.pullRequest)", /^GitHub finds no such pull request/],
  ["npm install @zed/codex-acp@1.2.3 failed: npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org/x failed", /^Could not reach registry\.npmjs\.org\./],
  ["agent answered with error -32000: Authentication required", /^The provider is not signed in\. Open Settings → Providers/],
  ["agent answered with error -32603: model overloaded", /^The agent answered with an error: model overloaded\.$/],
  ["agent answered with error -32603: API Error: Unable to connect to API (ENOTFOUND)", /^The agent could not reach its service\. Check the internet connection\. Then try again\.$/],
  ["agent connection closed; last stderr lines: node:internal\nError: Cannot find module 'x'", /^The agent stopped before it was done\..*Its last words: Error: Cannot find module 'x'\.$/],
  ["error sending request for url (https://github.com/sockulags/agent-os-harness/releases/latest/download/latest.json)", /^Could not reach github\.com\./],
  ["Failed to fetch", /^Harness did not answer\. Try again\./],
  ["C:\\Users\\a\\.harness\\settings.json has an error: expected `,` or `}` at line 7 column 3. Harness uses the last settings that loaded until you mend the file.",
    /settings\.json has an error on line 7: expected `,` or `}`\. Correct that line.*Harness uses the last settings/],
])("%s", (raw, words) => {
  const text = plain(raw);
  expect(text).toMatch(words);
  expect(text).not.toMatch(/os error|fatal:|program not found/);
  // A text may pass through here twice.
  expect(plain(text)).toBe(text);
});

it("shows only git's reason when no rule knows it", () => {
  expect(plain("git merge --no-edit topic failed: hint: something\nfatal: refusing to merge unrelated histories"))
    .toBe("Git could not finish: refusing to merge unrelated histories.");
});

it("leaves Harness's own sentences and unknown codes alone", () => {
  for (const text of ["Wait for this turn to finish.", "Something odd (os error 9999).", "GitHub says no: try later.", "disk"]) expect(plain(text)).toBe(text);
  expect(plain("this thread has no folder")).toBe("This thread has no folder.");
});

it("says what to do when another copy holds the connection threads use", () => {
  expect(plain("could not start the MCP server: Only one usage of each socket address is normally permitted. (os error 10048)")).toMatch(/^Threads cannot start, .*start Harness again\.$/);
});

it("reads any kind of failure", () => {
  expect(message(new Error("could not open x: nej (os error 5)"))).toContain(again);
  expect(message("Error: Thread changed.")).toBe("Thread changed.");
});
