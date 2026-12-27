use super::*;
use harness_contracts::{SquadSelection, SquadState};
use store::squad;

#[tauri::command(async)]
pub fn get_squad(threads: Service<'_>, id: String) -> Result<SquadState, String> {
    Ok(store::get(&threads.deps().home, &id)?.squad)
}

#[tauri::command(async)]
pub fn suggest_squad(
    threads: Service<'_>,
    id: String,
    message: String,
) -> Result<SquadSelection, String> {
    Ok(squad::suggest(get_squad(threads, id)?, &message))
}

#[tauri::command(async)]
pub fn edit_squad(
    app: AppHandle,
    threads: Service<'_>,
    id: String,
    assignment: Option<String>,
    selection: SquadSelection,
    confirm_removal: bool,
) -> Result<SquadState, String> {
    let state = squad::edit(
        &threads.deps().home,
        &id,
        assignment.as_deref(),
        selection,
        confirm_removal,
    )?;
    let _ = app.emit(CHANGED, ());
    Ok(state)
}
