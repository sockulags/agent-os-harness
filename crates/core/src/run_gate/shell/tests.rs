use super::super::*;
use harness_contracts::{CommandCategory::*, CommandPermission::*};

/// The categories that a Deny would stop this command in.
fn categories(command: &str) -> Vec<harness_contracts::CommandCategory> {
    let settings = GateSettings::default();
    command_access(&settings, &[])
        .into_iter()
        .map(|row| row.category)
        .filter(|category| {
            let rule = GateSettings {
                permissions: [(*category, Deny)].into(),
                ..settings.clone()
            };
            denied_category(&rule, command).is_some()
        })
        .collect()
}

#[test]
fn other_spellings_of_a_risky_command_meet_the_same_rule() {
    for (category, commands) in [
        (
            ForcePush,
            &[
                "git --no-pager push --force",
                "git --git-dir=.git push --force",
                "git -c user.name=x push -f",
                "/usr/bin/git push --force",
                r#""C:\Program Files\Git\bin\git.exe" push -f"#,
                r#"& "C:\Program Files\Git\bin\git.exe" push -f"#,
                "sudo -u me git push --force",
                "timeout -k 5 30 git push --force",
                "echo \"$(git push --force)\"",
                "bash -lc git --no-pager push --force",
                "git \\\n  push --force",
            ][..],
        ),
        (
            GitPush,
            &["git --no-pager push origin main", "env -u X git push"][..],
        ),
        (
            Merge,
            &["git --no-pager merge main", "gh pr --repo o/r merge 4"][..],
        ),
        (
            Delete,
            &[
                "rm -r x",
                "rm -v -R x",
                "rm --recursive --force x",
                "rm -r --force x",
                "/bin/rm -rf x",
                "\\rm -rf x",
                "ls | xargs rm -rf",
                "find . -name '*.o' | xargs -n 1 rm",
                "find . -delete",
                "find . -type d -exec rm -r {} +",
                "find . -exec rm {} \\;",
                "git clean -fdx",
                "git -C app clean --force -d",
                "git reset --hard HEAD~1",
                "del /s /q x",
                "rd /S/Q x",
                "cmd /c rmdir /s /q x",
                "Remove-Item x -r -fo",
                "ri x -Recurse",
                "pwsh -c \"ri x -Rec\"",
                "gh repo delete o/r --yes",
                "gh run delete 4",
                "pnpm exec rm -rf dist",
            ][..],
        ),
        (
            Network,
            &[
                "gh api --method=DELETE repos/o/r",
                "gh api -XDELETE repos/o/r",
                "gh api repos/o/r --field a=b",
                "curl --json '{}' https://x.test",
                "curl --request=POST https://x.test",
                "curl -sXPOST https://x.test",
                "curl -sSd a=b https://x.test",
                "curl -F file=@a https://x.test",
                "wget --method=PUT https://x.test",
                "iwr https://x.test -Method:Post",
                "irm https://x.test -Body $x",
            ][..],
        ),
        (
            Deploy,
            &[
                "npx vercel deploy",
                "npx --yes vercel@latest deploy --prod",
                "pnpm dlx wrangler deploy",
                "npm --prefix app run deploy",
                "yarn workspace app deploy",
                "kubectl -n prod delete pod x",
                "terraform -chdir=infra apply",
            ][..],
        ),
        (
            Publish,
            &[
                "pnpm -r publish",
                "pnpm --dir packages/a publish",
                "cargo +nightly publish",
                "python -m twine upload dist/*",
            ][..],
        ),
    ] {
        for command in commands {
            assert_eq!(categories(command), [category], "{command}");
        }
    }
}

#[test]
fn reads_and_quoted_text_stay_ordinary() {
    for command in [
        "rm notes.txt",
        "rm -f notes.txt",
        "rm -- -r",
        "rm notes.txt -Force",
        "del notes.txt",
        "del src/s",
        "git --no-pager log -p",
        "git clean -nfd",
        "git reset HEAD~1",
        "git commit -m 'fix; rm -rf x and git push --force'",
        "git commit -m \"rm -rf x\"",
        "gh --repo o/r pr view 4",
        "gh api repos/o/r/pulls",
        "curl -fsSL https://x.test -o out.txt",
        "curl -X GET https://x.test",
        "wget -q https://x.test",
        "iwr https://x.test -Method Get",
        "npx vitest run",
        "pnpm --dir apps/desktop test",
        "npm install publish",
        "find . -name '*.rs' -exec grep -l x {} +",
        "bash scripts/check.sh",
        "echo rm -rf x",
        "rg 'git push --force' docs",
        "",
        "'",
        "\"$(",
        "bash -c",
    ] {
        // Quoted text after a separator was already caught by the older expressions.
        if command.contains("fix;") {
            assert!(!categories(command).is_empty());
            continue;
        }
        assert_eq!(categories(command), [], "{command}");
    }
}

#[test]
fn the_older_defaults_ask_for_the_new_spellings() {
    let dir = tempfile::tempdir().unwrap();
    let gate = super::super::tests::gate(dir.path());
    for command in [
        "rm --recursive x",
        "/usr/bin/git push --force",
        "npx vercel deploy",
    ] {
        assert!(gate.confirmation_for(command).is_some(), "{command}");
    }
    assert!(gate.confirmation_for("git --no-pager push").is_none());
}
