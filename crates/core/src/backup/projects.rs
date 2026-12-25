//! Projects in a backup. A project is its chat, so it comes only with it.

use std::path::Path;

use harness_contracts::Project;

use super::conversations::local;
use super::names::plain_id;
use crate::projects;

/// Checks the backup's projects. A chat starts turns by itself when it hears news, and nothing
/// does that after an import before the user has written there.
pub(super) fn read(bytes: &[u8]) -> Result<Vec<Project>, String> {
    let all: Vec<Project> = serde_json::from_slice(bytes).map_err(|error| error.to_string())?;
    all.into_iter()
        .map(|mut project| {
            if !plain_id(&project.id) || !plain_id(&project.chat) {
                return Err("a project has an invalid number".to_owned());
            }
            project.name = projects::clean_name(&project.name)?;
            project.paused = true;
            project.repositories = std::mem::take(&mut project.repositories)
                .into_iter()
                .filter_map(|mut repository| {
                    repository.path = local(repository.path)?;
                    Some(repository)
                })
                .collect();
            Ok(project)
        })
        .collect()
}

/// Adds the projects that are missing here and whose chat is. One that is here already stays.
pub(super) fn merge(home: &Path, incoming: &[Project]) -> Result<(), String> {
    projects::change_all(home, |here| {
        for project in incoming {
            let chat = home.join("threads").join(&project.chat).join("meta.json");
            let known = here.iter().any(|own| own.id == project.id);
            if !known && chat.is_file() {
                here.push(project.clone());
            }
        }
        Ok(())
    })
}
