/**
 * What went wrong and what to do now, from the raw text of an error. The system's own words are
 * in the user's language and git's are in English, so the codes and git's fixed phrases decide.
 * A text no rule knows is shown as it is.
 */

const AGAIN = "Then try again.";
const ONLINE = "Check the internet connection. " + AGAIN;
const RESTART = "Restart Harness afterwards.";
const PROVIDERS = "Settings → Providers";

/** Windows codes first. Where Linux and macOS use the same number for something else, Windows wins. */
const CAUSES: [codes: number[], cause: string][] = [
  [[2, 3], "It is not there. It may have been moved, renamed or deleted."],
  [[1, 5, 13], "Harness is not allowed to open or change it. Check that your account has access and that no other program protects it. " + AGAIN],
  [[32, 33, 16, 26], "Another program is using it. Close that program. " + AGAIN],
  [[112, 39, 28, 122], "The disk is full. Free some space. " + AGAIN],
  [[19, 30], "The disk is write-protected, so nothing can be saved there."],
  [[21, 1167, 55, 53, 64, 67, 51, 59], "The drive or network folder does not answer. Connect it. " + AGAIN],
  [[206, 111, 36], "The path is too long for the system. Move the folder closer to the root of the drive. " + AGAIN],
  [[123, 267], "The system does not accept that name."],
  [[10048, 98, 48], "Another program already uses it. Close that program or restart the computer."],
  [[10061, 10060, 10054, 10053, 104, 110, 61, 60], "Nothing answered there. " + AGAIN],
  [[11001, 11002, 11003, 11004, 10051, 10065, 101, 113], "There is no connection. " + ONLINE],
];
const osCause = (code: number) => CAUSES.find(([codes]) => codes.includes(code))?.[1];

const PROGRAMS: Record<string, [name: string, get: string]> = {
  git: ["Git", "Install it from git-scm.com."],
  gh: ["GitHub CLI", "Install it from cli.github.com and sign in with gh auth login."],
  npm: ["npm", "Install Node.js from nodejs.org. npm comes with it."],
  npx: ["Node.js", "Install it from nodejs.org."],
  node: ["Node.js", "Install it from nodejs.org."],
};
function missing(program: string) {
  const [name, get] = PROGRAMS[program.replace(/\.(cmd|exe)$/i, "").toLowerCase()]
    ?? [program, `Install it, or correct the command under ${PROVIDERS}.`];
  return `${name} is not installed, or Harness cannot find it. ${get} ${RESTART}`;
}

const hostOf = (text: string) => /https?:\/\/([^/\s'":)]+)/.exec(text)?.[1] ?? /host:? '?([\w.-]+\.\w+)/i.exec(text)?.[1];
const offline = (text: string) => `Could not reach ${hostOf(text) ?? "the server"}. ${ONLINE}`;

type Rule = [when: RegExp, say: string | ((match: RegExpExecArray, text: string) => string)];

/** Programs that did not start. "program not found" is Rust's own text on Windows. */
const START: Rule[] = [
  [/could not start the MCP server: (?=[^\n]*(?:in use|os error (?:10048|98|48)\b))/i, "Threads cannot start, because another program uses the connection Harness needs. Close any other copy of Harness and start Harness again."],
  [/could not (?:run|start) `?([\w.@/\\:-]+?)`?: (?:program not found|[^\n]*\(os error (?:2|3)\))/i, ([, program]) => missing(program!)],
];

const GIT: Rule[] = [
  [/Unable to create '(.+?index\.lock)': File exists/, ([, lock]) => `Another Git program is working in this folder. Wait until it is done. ${AGAIN} If none is running, delete ${lock}.`],
  [/detected dubious ownership in repository at '(.+?)'/, ([, folder]) => `Git does not trust this folder, because another account owns it. If you trust it, run git config --global --add safe.directory "${folder}" in a terminal. ${AGAIN}`],
  [/not a git repository/i, "This folder is not a Git repository. Choose the repository's own folder, or run git init in it."],
  [/cannot change to '(.+?)'/, ([, folder]) => `Harness cannot open ${folder}. Check that the folder is there and that your account has access.`],
  [/invalid reference: HEAD|ambiguous argument 'HEAD'|bad revision 'HEAD'|not a valid object name:? '?HEAD|does not have any commits yet/i, `This repository has no commits yet. Make the first commit. ${AGAIN}`],
  [/Please tell me who you are|unable to auto-detect email/i, `Git does not know your name. Run git config --global user.name and user.email in a terminal. ${AGAIN}`],
  [/would be overwritten by|commit your changes or stash them|contains modified or untracked files/i, `Your own changes in this folder are in the way. Commit or stash them. ${AGAIN}`],
  [/Filename too long/i, `A file's path is too long for Windows. Run git config --global core.longpaths true in a terminal. ${AGAIN}`],
  [/No space left on device/i, "The disk is full. Free some space. " + AGAIN],
  [/Remote branch (\S+) not found/i, ([, branch]) => `The repository has no branch or tag named ${branch}. Check the name.`],
  [/repository '?(\S*?)'? not found|Repository not found/i, "The repository does not exist, or your account has no access to it. Check the address and your sign-in."],
  [/Authentication failed|could not read (?:Username|Password)|terminal prompts disabled|Permission denied \(publickey|Invalid username or (?:password|token)/i,
    (_, text) => `Git is not signed in to ${hostOf(text) ?? "the server"}. Sign in with gh auth login in a terminal. ${AGAIN}`],
  [/Could not resolve host|Failed to connect to|Couldn't connect|Connection (?:timed out|refused|reset)|Could not read from remote repository|CONNECT tunnel failed|unable to access 'https?:/i, (_, text) => offline(text)],
  [/No configured push destination|does not appear to be a git repository/i, "This folder has no Git remote. Add one with git remote add origin and its address."],
];

const GITHUB: Rule[] = [
  [/please run:\s+gh auth login|not logged in to any|HTTP 401|Bad credentials|authentication token .*(?:invalid|expired)/i, `GitHub CLI is not signed in. Run gh auth login in a terminal. ${AGAIN}`],
  [/API rate limit/i, "GitHub takes no more requests from your account for now. Wait up to an hour. " + AGAIN],
  [/SAML|organization has enabled/i, `The organization asks you to approve GitHub CLI first. Run gh auth refresh in a terminal. ${AGAIN}`],
  [/Could not resolve to an? (\w+)/, ([, what]) => `GitHub finds no such ${what === "PullRequest" ? "pull request" : what!.toLowerCase()}, or your account has no access to it.`],
  [/error connecting to|^(?:Get|Post|Put) "https?:/im, (_, text) => offline(text)],
  [/Pull Request is not mergeable|merge commit cannot be cleanly created/i, "GitHub cannot merge this pull request now. Resolve its conflicts or wait for its checks."],
];

const NPM: Rule[] = [
  [/npm (?:error|ERR!) code (?:ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ERR_SOCKET_TIMEOUT|E50\d)/i, (_, text) => offline(text)],
  [/npm (?:error|ERR!) code (?:EACCES|EPERM|EBUSY)/i, "npm may not change its files. Another program may be using them. Close other agents and terminals. " + AGAIN],
  [/npm (?:error|ERR!) code ENOSPC/i, "The disk is full. Free some space. " + AGAIN],
  [/npm (?:error|ERR!) code (?:E404|ETARGET)/i, "npm has no such package or version. Check the provider's command in settings.json."],
  [/npm (?:error|ERR!) code E40[13]/i, "npm may not read the package. Sign in with npm login, or check your registry in .npmrc. " + AGAIN],
];

const SIGNED_OUT = /auth(?:entication|orization)?[ _]required|not (?:logged|signed) in|\/login|invalid api key|\b401\b/i;
const NO_NETWORK = /unable to connect to api|fetch failed|stream disconnected|\b(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|ENETDOWN|ERR_INTERNET_DISCONNECTED)\b|error sending request|dns error|getaddrinfo/i;
const last = (text: string) => text.trim().split("\n").map((line) => line.trim()).filter(Boolean).at(-1) ?? "";
const AGENT: Rule[] = [
  [/agent answered with error (-?\d+): ([\s\S]+)/, ([, , said]) => SIGNED_OUT.test(said!)
    ? `The provider is not signed in. Open ${PROVIDERS}, test the connection and follow the steps there.`
    : NO_NETWORK.test(said!) ? `The agent could not reach its service. ${ONLINE}`
    : `The agent answered with an error: ${said}`],
  [/agent connection closed; last stderr lines:([\s\S]*)/, ([, said]) => SIGNED_OUT.test(said!)
    ? `The provider is not signed in. Open ${PROVIDERS}, test the connection and follow the steps there.`
    : `The agent stopped before it was done. If it happens again, test the connection under ${PROVIDERS}.${last(said!) ? ` Its last words: ${last(said!)}` : ""}`],
  [/message from agent did not match the protocol: ([\s\S]*)/, ([, why]) => `Harness could not read the agent's answer. Update the provider under ${PROVIDERS}. ${AGAIN} (${why})`],
  [/no provider named `(.+?)`/, ([, id]) => `The provider ${id} is no longer in Harness. Choose another one, or add it again under ${PROVIDERS}.`],
];

const OTHER: Rule[] = [
  // reqwest: the update check, the phone's notifications.
  [/error sending request for url|error trying to connect|dns error/i, (_, text) => offline(text)],
  [/Could not fetch a valid release JSON/i, "The update server gave no usable answer. Try again later."],
  [/The signature .*(?:could not be decoded|verif)|signature was created with a different key|signature verification failed/i, "The downloaded update is damaged or not made by Harness, so it was not installed. Try again later."],
  // A browser's own words for a request without an answer.
  [/^(?:Failed to fetch|Load failed|NetworkError when attempting[^\n]*)\.?$/i, "Harness did not answer. Try again. If it goes on, restart Harness."],
  [/^(.+?) (?:has an error|is not valid JSON|is damaged|is not valid): (.+?) at line (\d+) column \d+(?:\. ([\s\S]+))?$/,
    ([, file, why, line, then]) => `${file} has an error on line ${line}: ${why}. Correct that line, or undo your last change to the file.${then ? " " + then : ""}`],
];

/** `could not run git` and the like start lowercase in the code. Names of programs keep their case. */
export function sentence(text: string) {
  const first = /^[a-z]+(?='?[a-z]* )/.exec(text)?.[0];
  const upper = first && !(first in PROGRAMS) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
  return /[\s\S]*[\p{L}\p{N})`'"”]$/u.test(upper) && upper.includes(" ") && !upper.includes("\n") ? upper + "." : upper;
}

const PATH = /^(?:[A-Za-z]:[\\/]|\\\\|~?\/)/;
/** `C:\file: Access is denied. (os error 5)` in any language, also inside a longer text. */
function system(text: string) {
  return text.replace(/(^|: )((?:(?!: |\n).)*)\(os error (\d+)\)\.?/g, (all, colon: string, words: string, code: string, at: number) => {
    const refused = code === "111" && /refused/i.test(words);
    const cause = refused ? "Nothing answered there. " + AGAIN : osCause(Number(code));
    if (!cause) return all;
    const before = text.slice(0, at);
    // Only a path before the reason: `C:\file` alone is no sentence.
    if (colon && PATH.test(before) && !/ (?:cannot|could|is|stays|has) /.test(before)) return " cannot be used. " + cause;
    return colon ? ". " + cause : cause;
  });
}

function rule(rules: Rule[], text: string): string | undefined {
  for (const [when, say] of rules) {
    const match = when.exec(text);
    if (match) return typeof say === "string" ? say : say(match, text);
  }
}

export function plain(raw: string): string {
  const text = raw.trim().replace(/^(?:Error: )+/, "");
  // A system code says more than the words around it.
  const others = text.includes("(os error ") ? [] : [...NPM, ...GITHUB, ...GIT, ...OTHER];
  const known = rule([...START, ...AGENT, ...others], text);
  if (known) return sentence(known);
  // The command line git got says nothing to the user. Its reason does.
  const failed = /^(git|npm) [\s\S]*? failed: ([\s\S]+)$/.exec(text);
  if (failed) {
    const reason = failed[2]!.split("\n").map((line) => /^(?:fatal|error|npm error|npm ERR!):? (.+)$/.exec(line.trim())?.[1]).find(Boolean) ?? failed[2]!;
    return sentence(`${failed[1] === "git" ? "Git" : "npm"} could not finish: ${system(reason)}`);
  }
  return sentence(system(text));
}
