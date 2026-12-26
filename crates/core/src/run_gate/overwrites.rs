//! What a force push would take from the remote branch, as far as this repository knows it.
use super::*;
use harness_contracts::{LostCommit, Overwrites};

/// More than these would hide the question they belong to.
const NAMED: &str = "--max-count=3";

/// Reads only a plain `git push`. Where a shell, a quote or an unusual flag makes it unsure which
/// branches are meant, the card keeps to what is always true.
pub(super) fn overwrites(project: &Path, command: &str) -> Option<Overwrites> {
    if command.contains(|c: char| ";&|<>$`'\"\\\n(){}*".contains(c)) {
        return None;
    }
    let mut words = command.split_whitespace();
    if (words.next(), words.next()) != (Some("git"), Some("push")) {
        return None;
    }
    let mut forced = false;
    let mut names = Vec::new();
    for word in words {
        match word {
            "-f" | "--force" | "--force-with-lease" | "--force-if-includes" => forced = true,
            "-u" | "--set-upstream" => {}
            _ if word.starts_with('-') => return None,
            _ => names.push(word),
        }
    }
    // Without a branch by name, the push settings decide which ones go.
    let [remote, refspec] = names[..] else {
        return None;
    };
    let (refspec, plus) = refspec
        .strip_prefix('+')
        .map_or((refspec, false), |rest| (rest, true));
    let (from, to) = refspec.split_once(':').unwrap_or((refspec, refspec));
    if !(forced || plus) || from.is_empty() || to.is_empty() || to == "HEAD" {
        return None;
    }
    let branch = to.strip_prefix("refs/heads/").unwrap_or(to);
    let range = format!("{from}..refs/remotes/{remote}/{branch}");
    let commits = git(project, &["rev-list", "--count", &range, "--"])?
        .trim()
        .parse()
        .ok()?;
    let log = git(project, &["log", NAMED, "--format=%s%x1f%an", &range, "--"])?;
    let latest = log.lines().filter_map(|line| line.split_once('\x1f'));
    Some(Overwrites {
        branch: format!("{remote}/{branch}"),
        commits,
        latest: latest
            .map(|(subject, author)| LostCommit {
                subject: subject.into(),
                author: author.into(),
            })
            .collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_force_push_says_how_many_commits_are_only_on_the_remote_branch() {
        let dir = tempfile::tempdir().unwrap();
        let run = |args: &[&str]| {
            git(dir.path(), args).unwrap_or_else(|| panic!("git {args:?}"));
        };
        let commit = |text: &str| {
            run(&[
                "-c",
                "user.name=T",
                "-c",
                "user.email=t@example.com",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "--allow-empty",
                "-qm",
                text,
            ]);
        };
        run(&["init", "-qb", "main"]);
        commit("one");
        commit("two");
        commit("three");
        run(&["update-ref", "refs/remotes/origin/main", "main"]);
        run(&["reset", "-q", "--hard", "HEAD~2"]);
        let count = |command: &str| overwrites(dir.path(), command).map(|found| found.commits);
        assert_eq!(
            overwrites(dir.path(), "git push --force origin main"),
            Some(Overwrites {
                branch: "origin/main".into(),
                commits: 2,
                latest: ["three", "two"]
                    .map(|subject| LostCommit {
                        subject: subject.into(),
                        author: "T".into(),
                    })
                    .into(),
            })
        );
        assert_eq!(count("git push origin +HEAD:main"), Some(2));
        run(&["update-ref", "refs/remotes/origin/main", "main"]);
        assert_eq!(count("git push -f origin main"), Some(0));
        for unsure in [
            "git push origin main",
            "git push --force",
            "git push --force origin other",
            "cd app && git push --force origin main",
            "git push --force --all origin main",
            "git push --force origin :main",
        ] {
            assert_eq!(count(unsure), None, "{unsure}");
        }
    }
}
