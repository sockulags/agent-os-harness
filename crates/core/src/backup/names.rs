//! Which files a backup may hold. Names come from an untrusted archive, so anything Harness
//! would not have written itself is refused.

/// One allowed file, by what it is. The text is the name of its thread, folder or package.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Kind<'a> {
    Manifest,
    Settings,
    Theme,
    Preferences,
    Schedules,
    Projects,
    SkillLibrary,
    Meta(&'a str),
    Ledger(&'a str),
    Waiting(&'a str),
    Memory,
    Skill,
    Package,
    Media,
    ProjectFile,
}

const MAX_PATH: usize = 1024;
const MAX_NAME: usize = 200;
const MAX_DEPTH: usize = 40;

/// Device names Windows opens instead of a file, with any ending.
fn reserved(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name).trim_end();
    let stem = stem.to_uppercase();
    if matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$" | "CLOCK$"
    ) {
        return true;
    }
    ["COM", "LPT"]
        .iter()
        .filter_map(|device| stem.strip_prefix(device))
        .any(|port| {
            let mut port = port.chars();
            port.next()
                .is_some_and(|c| c.is_ascii_digit() || matches!(c, '¹' | '²' | '³'))
                && port.next().is_none()
        })
}

/// Whether every system takes `name` as one plain file or folder name.
pub(crate) fn portable(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MAX_NAME
        && !name.ends_with(['.', ' '])
        && !name.starts_with(' ')
        && !name.chars().any(|c| {
            c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
        })
        && !name.eq_ignore_ascii_case(".git")
        && !reserved(name)
}

/// Names Harness makes for threads and the like.
pub(super) fn plain_id(id: &str) -> bool {
    portable(id)
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
}

/// None for anything a backup never holds.
pub(super) fn classify(path: &str) -> Option<Kind<'_>> {
    let parts: Vec<&str> = path.split('/').collect();
    if path.len() > MAX_PATH || parts.len() > MAX_DEPTH || !parts.iter().all(|part| portable(part))
    {
        return None;
    }
    Some(match parts.as_slice() {
        ["manifest.json"] => Kind::Manifest,
        ["settings.json"] => Kind::Settings,
        ["theme.json"] => Kind::Theme,
        ["preferences.md"] => Kind::Preferences,
        ["automations.json"] => Kind::Schedules,
        ["projects.json"] => Kind::Projects,
        ["skill-library.json"] => Kind::SkillLibrary,
        ["threads", id, "meta.json"] if plain_id(id) => Kind::Meta(id),
        ["threads", id, "ledger.jsonl"] if plain_id(id) => Kind::Ledger(id),
        ["threads", id, "waiting.json"] if plain_id(id) => Kind::Waiting(id),
        ["project-memory", key, "decisions.json" | "map-choice.json"] if plain_id(key) => {
            Kind::Memory
        }
        ["skills", _, _, ..] => Kind::Skill,
        ["packages", package, _, ..] if package.starts_with("package-") => Kind::Package,
        ["media", _, _, ..] => Kind::Media,
        ["project-files", id, _, ..] if plain_id(id) => Kind::ProjectFile,
        _ => return None,
    })
}

/// Opening such a path contacts another computer, which a file from outside must not cause.
pub(super) fn on_network(path: &str) -> bool {
    let path = path.replace('\\', "/");
    let Some(rest) = path.strip_prefix("//") else {
        return false;
    };
    // `\\?\C:\` is a local drive in its long form.
    let drive = rest
        .strip_prefix("?/")
        .and_then(|rest| rest.as_bytes().get(..2));
    !drive.is_some_and(|drive| drive[0].is_ascii_alphabetic() && drive[1] == b':')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_harness_files_with_portable_names_pass() {
        for good in [
            "manifest.json",
            "threads/t20261215070721-7185c200/ledger.jsonl",
            "media/1766-0/bild på katt.png",
            "skills/my-skill/scripts/run.py",
            "packages/package-aB3/plugins/.config/x",
            "project-memory/a_b-C/decisions.json",
        ] {
            assert!(classify(good).is_some(), "{good}");
        }
        for bad in [
            "",
            "../settings.json",
            "media/../settings.json",
            "media/x/../../remote.json",
            "/settings.json",
            "C:/settings.json",
            "media/C:/x",
            "media\\x\\y",
            "media/x\\..\\..\\y",
            "media/x/a:stream",
            "media//x",
            "media/x/",
            "media/x",
            "media/x/CON",
            "media/x/nul.txt",
            "media/x/Com1.log",
            "media/x/LPT¹",
            "media/x/dot.",
            "media/x/space ",
            "media/x/line\nbreak",
            "packages/package-a/.git/config",
            "packages/other/x",
            "threads/a.b/meta.json",
            "threads/a/run.json",
            "threads/a/deep/meta.json",
            "remote.json",
            "providers.json",
            "thread-rows.json",
            "logs/harness.log",
            "Settings.json",
        ] {
            assert_eq!(classify(bad), None, "{bad}");
        }
        assert!(portable("common.txt") && portable("com10") && portable("console"));
    }

    #[test]
    fn network_paths_are_told_from_local_ones() {
        for far in [
            r"\\evil\share\a.png",
            "//evil/share",
            r"\\?\UNC\evil\x",
            r"\\.\pipe\x",
        ] {
            assert!(on_network(far), "{far}");
        }
        for near in [r"C:\a", "/home/a", r"\\?\C:\a", "a//b"] {
            assert!(!on_network(near), "{near}");
        }
    }
}
