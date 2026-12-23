use super::*;

/// Spec 73: the thread's messages, numbered from 1 in order: the user's (also those sent into a
/// running turn), the main agent's, and the reports of finished workers. `read_thread` and the
/// hand-over use the same numbers.
pub fn thread_messages(entries: &[LedgerEntry], agent: &str) -> Vec<(usize, String)> {
    // Each message names the agent that wrote it; a hand-over changes who that is.
    let mut agent = entries
        .iter()
        .find_map(|entry| match &entry.event {
            ThreadEvent::MainAgentChanged { from, .. } => Some(from.clone()),
            _ => None,
        })
        .unwrap_or_else(|| agent.to_owned());
    let mut messages = Vec::new();
    for entry in entries {
        if let ThreadEvent::MainAgentChanged { to, .. } = &entry.event {
            agent = to.clone();
            continue;
        }
        let text = match (&entry.worker, &entry.event) {
            (None, ThreadEvent::UserMessage { text, .. }) => format!("User: {}", text.trim()),
            (None, ThreadEvent::SideQuestion { worker, text }) => {
                format!("Side question to {worker} (context only): {}", text.trim())
            }
            (None, ThreadEvent::Steered { text, .. }) => {
                format!("User (during the turn): {}", text.trim())
            }
            (None, ThreadEvent::AgentMessage { text }) => {
                format!("Main agent ({agent}): {}", text.trim())
            }
            (
                _,
                ThreadEvent::WorkerFinished {
                    worker,
                    state,
                    report,
                    ..
                },
            ) => format!("Worker {worker} ({}): {}", plain(state), report.trim()),
            _ => continue,
        };
        messages.push((messages.len() + 1, text));
    }
    messages
}
