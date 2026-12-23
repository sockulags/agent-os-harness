//! The choice the user makes for the next turn.
use super::*;

/// Spec 58: a model, thought level or trust level the user picked in the open thread, waiting for
/// the session to be free. It holds from the next turn; a running turn keeps what it started with.
#[derive(Clone, Default)]
pub struct ChoiceSlot(Arc<Mutex<Option<ThreadChoice>>>);

impl ChoiceSlot {
    pub fn set(&self, choice: ThreadChoice) {
        *self.lock() = Some(choice);
    }

    pub fn peek(&self) -> Option<ThreadChoice> {
        self.lock().clone()
    }

    pub(super) fn take(&self) -> Option<ThreadChoice> {
        self.lock().take()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Option<ThreadChoice>> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// Spec 58 for a thread that is not open: its next session starts with the choice.
pub fn change_stored_choice(
    deps: &SessionDeps,
    id: &str,
    choice: ThreadChoice,
) -> Result<(), SessionError> {
    let _lease = ThreadSession::lease(deps, id)?;
    let mut thread = deps.store().open(id)?;
    thread.set_choice(choice).map_err(Into::into)
}
