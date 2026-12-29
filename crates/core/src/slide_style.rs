//! The deck that new slides take their look from. It is an ordinary deck: `slides-style.slides.html`
//! in the project's folder, or in the Harness home for all projects. The project's goes first.

use std::fs;
use std::path::{Path, PathBuf};

use harness_contracts::{SlideStyles, ThreadFile};

use crate::ledger::ThreadStore;
use crate::thread_files;

pub const FILE: &str = "slides-style.slides.html";
const MAX_BYTES: usize = 2 * 1024 * 1024;
/// A picture written into the file. Longer ones are left out of what an agent reads.
const MAX_DATA: usize = 600;

/// The style for all projects, if that is the file `path` names.
pub(crate) fn named(home: &Path, path: &str) -> Option<PathBuf> {
    let file = home.join(FILE);
    (Path::new(path) == file && file.is_file()).then_some(file)
}

/// A project may come from someone else, so a link in it to a file elsewhere is no style.
fn read(folder: &Path, name: String) -> Result<Option<ThreadFile>, String> {
    let file = folder.join(FILE);
    let inside = matches!((file.canonicalize(), folder.canonicalize()), (Ok(file), Ok(folder)) if file.starts_with(&folder));
    (inside && file.is_file())
        .then(|| thread_files::open(&file, name))
        .transpose()
}

pub fn list(store: &ThreadStore, id: &str, home: &Path) -> Result<SlideStyles, String> {
    Ok(SlideStyles {
        project: read(&thread_files::root(store, id)?, FILE.into())?,
        everywhere: read(home, home.join(FILE).to_string_lossy().into_owned())?,
    })
}

/// Puts a deck in place as the style, or takes the style away. Answers with the one before.
pub fn set(folder: &Path, text: Option<&str>) -> Result<Option<String>, String> {
    let failed = |error: std::io::Error| format!("Cannot save the style: {error}");
    let before = read(folder, FILE.into())?.map(|file| file.text);
    let file = folder.join(FILE);
    match text {
        Some(text) if text.len() > MAX_BYTES => {
            return Err("The style would be larger than 2 MB, so it was not saved.".into());
        }
        Some(text) => {
            fs::create_dir_all(folder).map_err(failed)?;
            crate::atomic::replace(&file, text.as_bytes(), true).map_err(failed)?;
        }
        None if before.is_some() => fs::remove_file(&file).map_err(failed)?,
        None => {}
    }
    Ok(before)
}

pub fn set_for_thread(
    store: &ThreadStore,
    id: &str,
    text: Option<&str>,
) -> Result<Option<String>, String> {
    set(&thread_files::root(store, id)?, text)
}

/// What an agent that makes slides is told about the user's style.
pub(crate) fn for_agent(home: &Path, project: Option<&Path>) -> Result<String, String> {
    let places = [
        project.map(|project| (project, "this project")),
        Some((home, "all projects")),
    ];
    for (folder, scope) in places.into_iter().flatten() {
        let path = folder.join(FILE);
        if let Some(style) = read(folder, path.to_string_lossy().into_owned())? {
            return Ok(format!(
                "The user's style for {scope} is the file {}. Start a new deck as a copy of that file, made with a command, and then replace its slides. Long picture data is left out below, so never write the file from this text.\n\n{}",
                style.path,
                without_data(&style.text)
            ));
        }
    }
    Ok("The user has chosen no style. Read the one of these that suits the subject best: styles/signal.html (large bold type on white with red, for plain facts and launches), styles/harbor.html (thin type on deep blue-green, for a room with the lights down) or styles/almanac.html (a serif with a wine-red panel, for reading, culture and longer thoughts), unless the user has described a look.".into())
}

fn without_data(text: &str) -> String {
    let mut rest = text;
    let mut out = String::with_capacity(text.len());
    while let Some(at) = rest.find("data:") {
        let (before, data) = rest.split_at(at);
        out.push_str(before);
        let end = data.find(['"', '\'', ')', '\n', '<']).unwrap_or(data.len());
        let kept = data[..end].find(',').map_or(5, |comma| comma + 1);
        if end > MAX_DATA {
            out.push_str(&data[..kept]);
            out.push_str("[left out]");
        } else {
            out.push_str(&data[..end]);
        }
        rest = &data[end..];
    }
    out + rest
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn a_link_out_of_the_project_is_not_read_as_a_style() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("shop");
        fs::create_dir_all(&root).unwrap();
        fs::write(dir.path().join("private.txt"), "secret").unwrap();
        std::os::unix::fs::symlink(dir.path().join("private.txt"), root.join(FILE)).unwrap();
        assert!(read(&root, FILE.into()).unwrap().is_none());
        assert!(
            !for_agent(&dir.path().join("home"), Some(&root))
                .unwrap()
                .contains("secret")
        );
        assert_eq!(set(&root, Some("mine")).unwrap(), None);
        assert_eq!(
            fs::read_to_string(dir.path().join("private.txt")).unwrap(),
            "secret"
        );
    }

    #[test]
    fn the_projects_style_goes_before_the_one_for_all_and_can_be_taken_away() {
        let dir = tempfile::tempdir().unwrap();
        let (home, root) = (dir.path().join("home"), dir.path().join("shop"));
        fs::create_dir_all(&root).unwrap();
        let store = ThreadStore::new(dir.path().join("threads"));
        let thread = store.create("Slides", "test", root.to_str()).unwrap();
        let id = thread.meta().id.clone();
        assert_eq!(list(&store, &id, &home).unwrap(), SlideStyles::default());
        assert!(
            for_agent(&home, Some(&root))
                .unwrap()
                .contains("styles/signal.html")
        );
        assert_eq!(set(&home, Some("all")).unwrap(), None);
        assert_eq!(set_for_thread(&store, &id, Some("one")).unwrap(), None);
        let styles = list(&store, &id, &home).unwrap();
        assert_eq!(styles.project.unwrap().path, FILE);
        let shared = styles.everywhere.unwrap();
        assert_eq!(named(&home, &shared.path), Some(home.join(FILE)));
        assert_eq!(
            named(&home, home.join("settings.json").to_str().unwrap()),
            None
        );
        assert!(for_agent(&home, Some(&root)).unwrap().ends_with("one"));
        assert_eq!(
            set_for_thread(&store, &id, None).unwrap().as_deref(),
            Some("one")
        );
        assert!(for_agent(&home, Some(&root)).unwrap().ends_with("all"));
        assert_eq!(set(&home, None).unwrap().as_deref(), Some("all"));
        assert_eq!(set(&home, None).unwrap(), None);
    }

    #[test]
    fn an_agent_reads_the_style_without_long_picture_data() {
        let long = "A".repeat(2000);
        let text = format!(
            "--logo: url(\"data:image/png;base64,{long}\"); <img src='data:image/svg+xml,%3Csvg/%3E'>"
        );
        assert_eq!(
            without_data(&text),
            "--logo: url(\"data:image/png;base64,[left out]\"); <img src='data:image/svg+xml,%3Csvg/%3E'>"
        );
    }
}
