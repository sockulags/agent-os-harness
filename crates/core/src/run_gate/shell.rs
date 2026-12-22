//! Reads a shell request as programs and arguments, so the command rules see what runs rather
//! than how it was spelled.
//!
//! Every recognized program becomes one plain command: launchers, paths, global options and
//! alternative flags are gone. `/usr/bin/git --no-pager push --force` reads `git push --force`.
//! The rules match these next to the original text, so this only ever finds more. It is not a
//! sandbox: scripts, aliases and encoded commands stay unreadable here.

mod programs;

use programs::describe;

/// Nested shells and launchers followed before giving up.
const DEPTH: usize = 6;

/// The original request followed by the plain form of each command in it.
pub(crate) struct Commands(Vec<String>);

impl Commands {
    pub(crate) fn read(command: &str) -> Self {
        let mut found = vec![command.to_owned()];
        script(command, DEPTH, &mut found);
        Self(found)
    }

    pub(crate) fn any(&self, matches: impl Fn(&str) -> bool) -> bool {
        self.0.iter().any(|command| matches(command))
    }
}

fn script(text: &str, depth: usize, found: &mut Vec<String>) {
    if depth == 0 {
        return;
    }
    let (commands, nested) = split(text);
    for words in commands {
        simple(&words, depth, found);
    }
    for inner in nested {
        script(&inner, depth - 1, found);
    }
}

/// The words of each command, and the scripts inside double-quoted substitutions.
fn split(text: &str) -> (Vec<Vec<String>>, Vec<String>) {
    let mut commands = vec![Vec::new()];
    let mut nested = Vec::new();
    let mut word = String::new();
    let mut open = false;
    let mut chars = text.chars().peekable();
    let end = |word: &mut String, open: &mut bool, commands: &mut Vec<Vec<String>>| {
        if std::mem::take(open) || !word.is_empty() {
            let words: &mut Vec<String> = commands.last_mut().expect("one command is always open");
            words.push(std::mem::take(word));
        }
    };
    while let Some(c) = chars.next() {
        match c {
            '\'' => {
                open = true;
                word.extend(chars.by_ref().take_while(|c| *c != '\''));
            }
            '"' => {
                open = true;
                while let Some(c) = chars.next() {
                    match c {
                        '"' => break,
                        '\\' if matches!(chars.peek(), Some('"' | '\\' | '$' | '`')) => {
                            word.extend(chars.next());
                        }
                        '$' if chars.peek() == Some(&'(') => {
                            chars.next();
                            let mut level = 1;
                            let inner: String = chars
                                .by_ref()
                                .take_while(|c| {
                                    level += i32::from(*c == '(') - i32::from(*c == ')');
                                    level > 0
                                })
                                .collect();
                            nested.push(inner);
                        }
                        '`' => nested.push(chars.by_ref().take_while(|c| *c != '`').collect()),
                        c => word.push(c),
                    }
                }
            }
            // A Windows path keeps its backslashes; an escaped separator is part of the word.
            '\\' => match chars.peek() {
                Some('\n') => {
                    chars.next();
                }
                Some('\r') => {
                    chars.next();
                    chars.next_if_eq(&'\n');
                }
                Some(c) if !c.is_alphanumeric() && !matches!(c, '.' | '_' | '-') => {
                    open = true;
                    word.extend(chars.next());
                }
                _ => word.push('\\'),
            },
            // PowerShell continues a line with a backtick.
            '`' if matches!(chars.peek(), Some('\r' | '\n')) => {
                chars.next();
                chars.next_if_eq(&'\n');
                end(&mut word, &mut open, &mut commands);
            }
            ';' | '&' | '|' | '(' | ')' | '`' | '\n' => {
                end(&mut word, &mut open, &mut commands);
                commands.push(Vec::new());
            }
            c if c.is_whitespace() => end(&mut word, &mut open, &mut commands),
            c => word.push(c),
        }
    }
    end(&mut word, &mut open, &mut commands);
    (commands, nested)
}

/// The program's name without its folder, version or Windows extension.
fn program(word: &str) -> String {
    let name = word.rsplit(['/', '\\']).next().unwrap_or_default();
    let name = name.split('@').next().unwrap_or_default().to_lowercase();
    for extension in [".exe", ".cmd", ".bat", ".ps1"] {
        if let Some(stem) = name.strip_suffix(extension) {
            return stem.to_owned();
        }
    }
    name
}

fn assignment(word: &str) -> bool {
    word.split_once('=').is_some_and(|(name, _)| {
        !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
    })
}

/// The arguments after leading options. `valued` options take the next word too.
fn after_options<'a>(words: &'a [String], valued: &[&str]) -> &'a [String] {
    let mut at = 0;
    while let Some(word) = words.get(at) {
        if word == "--" {
            at += 1;
            break;
        }
        if !word.starts_with('-') || word == "-" {
            break;
        }
        at += if valued.contains(&word.as_str()) {
            2
        } else {
            1
        };
    }
    &words[at.min(words.len())..]
}

fn simple(words: &[String], depth: usize, found: &mut Vec<String>) {
    let Some(at) = words.iter().position(|word| {
        !assignment(word)
            && !matches!(
                word.as_str(),
                "do" | "then" | "else" | "elif" | "if" | "while" | "until" | "!" | "{"
            )
    }) else {
        return;
    };
    let name = program(&words[at]);
    let rest = &words[at + 1..];
    if depth == 0 {
        return;
    }
    let again = |rest: &[String], found: &mut Vec<String>| simple(rest, depth - 1, found);
    match name.as_str() {
        "sudo" | "doas" => again(
            after_options(
                rest,
                &["-u", "-g", "-h", "-p", "-C", "-D", "-R", "-T", "-U"],
            ),
            found,
        ),
        "env" => again(
            after_options(rest, &["-u", "-C", "--unset", "--chdir"]),
            found,
        ),
        "nohup" | "command" | "exec" | "builtin" | "setsid" | "stdbuf" | "start" | "call" => {
            again(after_options(rest, &["-a", "-i", "-o", "-e"]), found);
        }
        "time" => again(after_options(rest, &["-f", "-o"]), found),
        "nice" => again(after_options(rest, &["-n", "--adjustment"]), found),
        "timeout" => {
            let rest = after_options(rest, &["-s", "-k", "--signal", "--kill-after"]);
            again(rest.get(1..).unwrap_or_default(), found);
        }
        "wsl" => again(after_options(rest, &["-d", "-u", "--cd"]), found),
        "xargs" => {
            let valued = ["-I", "-n", "-P", "-L", "-d", "-a", "-s", "-E"];
            let run = after_options(rest, &valued);
            // The file list arrives on stdin, so even a plain rm can take a whole tree.
            if run.first().is_some_and(|word| program(word) == "rm") {
                found.push(format!("{} xargs", programs::DELETE));
            }
            again(run, found);
        }
        "npx" | "bunx" | "pnpx" | "uvx" => {
            again(after_options(rest, &["-p", "--package", "--from"]), found);
        }
        "npm" | "pnpm" | "yarn" | "bun" | "uv" | "poetry" => {
            let rest = after_options(rest, programs::PACKAGE_OPTIONS);
            let runs = match name.as_str() {
                "uv" | "poetry" => ["run", "tool"].as_slice(),
                _ => ["exec", "dlx", "x"].as_slice(),
            };
            if let Some((verb, run)) = rest.split_first()
                && runs.contains(&verb.as_str())
            {
                let run = run.strip_prefix(&["run".to_owned()]).unwrap_or(run);
                again(after_options(run, &["-p", "--package", "--from"]), found);
            }
            found.extend(describe(&name, rest));
        }
        "python" | "python3" | "py" => {
            if let Some(module) = rest.iter().position(|word| word == "-m") {
                again(&rest[module + 1..], found);
            }
        }
        "bash" | "sh" | "zsh" | "dash" | "ksh" => {
            let flag = |word: &String| {
                word.starts_with('-') && !word.starts_with("--") && word.contains('c')
            };
            if let Some(at) = rest.iter().position(flag) {
                nested(&rest[at + 1..], depth, found);
            }
        }
        "pwsh" | "powershell" => {
            let flag = |word: &String| {
                let word = word.to_lowercase();
                word.len() > 1 && "-command".starts_with(&word)
            };
            match rest.iter().position(flag) {
                Some(at) => nested(&rest[at + 1..], depth, found),
                None => nested(after_options(rest, &[]), depth, found),
            }
        }
        "cmd" => {
            let flag = |word: &String| matches!(word.to_lowercase().as_str(), "/c" | "/k");
            if let Some(at) = rest.iter().position(flag) {
                nested(&rest[at + 1..], depth, found);
            }
        }
        "eval" | "invoke-expression" | "iex" => nested(rest, depth, found),
        "find" => {
            found.extend(describe(&name, rest));
            let flag = |word: &String| matches!(word.as_str(), "-exec" | "-execdir" | "-ok");
            for (at, _) in rest
                .iter()
                .enumerate()
                .filter(|(_, word)| flag(word))
                .take(8)
            {
                again(&rest[at + 1..], found);
            }
        }
        _ => found.extend(describe(&name, rest)),
    }
}

/// A script handed to another shell. Providers may also send the argument list joined, so the
/// remaining words count as one script.
fn nested(words: &[String], depth: usize, found: &mut Vec<String>) {
    script(&words.join(" "), depth - 1, found);
}

#[cfg(test)]
mod tests;
