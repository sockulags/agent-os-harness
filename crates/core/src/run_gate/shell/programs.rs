//! The plain form of the programs the command rules know.

use super::{after_options, program};

/// What every recursive or irreversible delete reads as.
pub(super) const DELETE: &str = "rm -rf";

pub(super) const PACKAGE_OPTIONS: &[&str] = &[
    "-C",
    "-F",
    "-w",
    "--cwd",
    "--dir",
    "--filter",
    "--prefix",
    "--registry",
    "--workspace",
    "--project",
    "--directory",
];

/// One command line. An argument keeps no character that could look like a second command.
fn line(name: &str, words: &[String]) -> String {
    let mut line = name.to_owned();
    for word in words {
        line.push(' ');
        line.extend(word.chars().map(|c| {
            if c.is_whitespace() || matches!(c, ';' | '&' | '|' | '(' | ')' | '`' | '$') {
                '_'
            } else {
                c
            }
        }));
    }
    line
}

/// Whether a short or long option is present, also inside a group such as `-rf`.
fn has(words: &[String], short: char, long: &str) -> bool {
    words
        .iter()
        .take_while(|word| *word != "--")
        .any(|word| match word.strip_prefix("--") {
            Some(name) => !name.is_empty() && name == long,
            None => word
                .strip_prefix('-')
                .is_some_and(|group| group.contains(short)),
        })
}

/// `rm` is also PowerShell's alias, where `-Force` alone removes no tree.
fn rm(words: &[String]) -> bool {
    let options = words.split(|word| word == "--").next().unwrap_or_default();
    options.iter().any(|word| {
        word == "--recursive"
            || word.strip_prefix('-').is_some_and(|group| {
                group.contains(['r', 'R']) && group.chars().all(|c| "rRfidvPIWx".contains(c))
            })
    }) || recurse(options)
}

/// PowerShell accepts any unambiguous start of a parameter, with or without `:$true`.
fn recurse(words: &[String]) -> bool {
    words.iter().any(|word| {
        let word = word.to_lowercase();
        let name = word.split(':').next().unwrap_or_default();
        name.len() > 1 && "-recurse".starts_with(name)
    })
}

fn slash_s(words: &[String]) -> bool {
    words.iter().any(|word| {
        word.strip_prefix('/').is_some_and(|flags| {
            let mut flags = flags.split('/');
            flags.clone().all(|flag| flag.len() == 1)
                && flags.any(|flag| flag == "s" || flag == "S")
        })
    })
}

pub(super) fn describe(name: &str, words: &[String]) -> Vec<String> {
    let delete = |yes: bool| {
        if yes {
            vec![line(DELETE, words)]
        } else {
            Vec::new()
        }
    };
    match name {
        "git" => git(words),
        "gh" => gh(words),
        "rm" => delete(rm(words)),
        "del" | "erase" | "rd" | "rmdir" => delete(slash_s(words) || recurse(words)),
        "remove-item" | "ri" => delete(recurse(words)),
        "find" => {
            let removes = words.windows(2).any(|pair| {
                matches!(pair[0].as_str(), "-exec" | "-execdir" | "-ok")
                    && program(&pair[1]) == "rm"
            });
            delete(removes || words.iter().any(|word| word == "-delete"))
        }
        "curl" => curl(words),
        "wget" => {
            let writes = words.iter().any(|word| {
                word.starts_with("--post-")
                    || word.starts_with("--body-")
                    || word
                        .strip_prefix("--method=")
                        .is_some_and(|method| write_method(method))
            }) || pair(words, "--method").is_some_and(write_method);
            api_write("curl", writes)
        }
        "invoke-webrequest" | "invoke-restmethod" | "iwr" | "irm" => {
            let writes = words.iter().enumerate().any(|(at, word)| {
                let word = word.to_lowercase();
                let (flag, value) = word.split_once(':').unwrap_or((&word, ""));
                flag == "-body"
                    || flag == "-infile"
                    || (flag.len() > 2
                        && "-method".starts_with(flag)
                        && (write_method(value)
                            || words.get(at + 1).is_some_and(|next| write_method(next))))
            });
            api_write("curl", writes)
        }
        "npm" | "pnpm" | "yarn" | "bun" | "uv" | "poetry" | "cargo" | "gem" => {
            let plain: Vec<String> = words
                .iter()
                .filter(|word| !word.starts_with('-') && !word.starts_with('+'))
                .cloned()
                .collect();
            // `yarn workspace app deploy` names the package before the script.
            let plain = match plain.as_slice() {
                [workspace, _, rest @ ..] if workspace == "workspace" => rest,
                all => all,
            };
            let name = if name == "bun" { "npm" } else { name };
            match plain.first().map(String::as_str) {
                Some("unpublish") => vec![line("npm publish", &plain[1..])],
                _ => vec![line(name, plain)],
            }
        }
        "kubectl" | "helm" | "oc" => {
            let valued = [
                "-n",
                "--namespace",
                "--context",
                "--kubeconfig",
                "--kube-context",
                "--cluster",
            ];
            let name = if name == "oc" { "kubectl" } else { name };
            vec![line(name, after_options(words, &valued))]
        }
        "terraform" | "tofu" | "pulumi" => {
            let name = if name == "tofu" { "terraform" } else { name };
            vec![line(
                name,
                after_options(words, &["-C", "--cwd", "-s", "--stack"]),
            )]
        }
        "vercel" | "netlify" | "flyctl" | "fly" | "firebase" | "wrangler" | "twine" | "dotnet"
        | "sendmail" | "mail" | "mailx" | "send-mailmessage" => vec![line(name, words)],
        _ => Vec::new(),
    }
}

fn git(words: &[String]) -> Vec<String> {
    let valued = [
        "-C",
        "-c",
        "--git-dir",
        "--work-tree",
        "--namespace",
        "--exec-path",
        "--super-prefix",
        "--config-env",
    ];
    let rest = after_options(words, &valued);
    let mut lines = vec![line("git", rest)];
    let Some((verb, options)) = rest.split_first() else {
        return lines;
    };
    let removes = match verb.as_str() {
        "clean" => has(options, 'f', "force") && !has(options, 'n', "dry-run"),
        "reset" => options.iter().any(|word| word == "--hard"),
        _ => false,
    };
    if removes {
        lines.push(DELETE.to_owned() + " git-" + verb);
    }
    lines
}

fn gh(words: &[String]) -> Vec<String> {
    let mut plain = Vec::new();
    let mut words = words.iter();
    while let Some(word) = words.next() {
        match word.as_str() {
            "-R" | "--repo" | "--hostname" => {
                words.next();
            }
            word if word.starts_with("--repo=") || word.starts_with("-R") => {}
            _ => plain.push(word.clone()),
        }
    }
    let mut lines = vec![line("gh", &plain)];
    let (area, verb) = match plain.as_slice() {
        [area, verb, ..] => (area.as_str(), verb.as_str()),
        _ => return lines,
    };
    if area == "api" {
        let writes = plain.iter().any(|word| {
            word.strip_prefix("--method=").is_some_and(write_method)
                || word.strip_prefix("-X").is_some_and(write_method)
                || ["--field", "--raw-field", "--input"]
                    .iter()
                    .any(|flag| word.starts_with(flag))
                || (word.len() > 2 && (word.starts_with("-f") || word.starts_with("-F")))
        });
        lines.extend(api_write("gh api", writes));
    } else if verb == "delete" && !matches!(area, "issue" | "release") {
        lines.push(format!("{DELETE} gh-{area}"));
    }
    lines
}

fn curl(words: &[String]) -> Vec<String> {
    let mut method = None;
    let mut sends = false;
    let mut as_query = false;
    for (at, word) in words.iter().enumerate() {
        let next = words.get(at + 1).map(String::as_str);
        if let Some(long) = word.strip_prefix("--") {
            let (name, value) = match long.split_once('=') {
                Some((name, value)) => (name, Some(value)),
                None => (long, next),
            };
            match name {
                "request" => method = value,
                "json" | "form" | "form-string" | "upload-file" => sends = true,
                "get" => as_query = true,
                name if name.starts_with("data") => sends = true,
                _ => {}
            }
        } else if let Some(group) = word.strip_prefix('-') {
            for (index, flag) in group.char_indices() {
                match flag {
                    'X' => {
                        let value = &group[index + 1..];
                        method = if value.is_empty() { next } else { Some(value) };
                        break;
                    }
                    'd' | 'F' | 'T' => {
                        sends = true;
                        break;
                    }
                    'G' => as_query = true,
                    // These take the rest of the group as their value.
                    'A' | 'b' | 'c' | 'C' | 'D' | 'e' | 'E' | 'H' | 'K' | 'm' | 'o' | 'P' | 'Q'
                    | 'r' | 't' | 'u' | 'U' | 'w' | 'x' | 'y' | 'Y' | 'z' => break,
                    _ => {}
                }
            }
        }
    }
    api_write(
        "curl",
        method.map_or(sends && !as_query, |method| {
            write_method(method) || (sends && !method.eq_ignore_ascii_case("get"))
        }),
    )
}

fn pair<'a>(words: &'a [String], flag: &str) -> Option<&'a str> {
    let at = words.iter().position(|word| word == flag)?;
    words.get(at + 1).map(String::as_str)
}

fn write_method(method: &str) -> bool {
    ["post", "put", "patch", "delete"].contains(&method.to_lowercase().as_str())
}

fn api_write(name: &str, writes: bool) -> Vec<String> {
    writes
        .then(|| format!("{name} -X POST"))
        .into_iter()
        .collect()
}
