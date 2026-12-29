//! Read answers from their owning threads. They are never appended to the chat ledger.
use super::*;
use harness_contracts::{LedgerEntry, ProjectAnswer, ThreadEvent};
use std::collections::HashMap;

#[tauri::command]
pub async fn project_answers(
    threads: Service<'_>,
    id: String,
    sources: Vec<String>,
) -> Result<Vec<ProjectAnswer>, String> {
    let deps = threads.deps();
    crate::aside(move || {
        let project = store::get(&deps.home, &id)?;
        let store = deps.store();
        let mut result = Vec::new();
        for thread in sources.into_iter().collect::<HashSet<_>>() {
            let Ok(meta) = store.meta(&thread) else {
                continue;
            };
            if meta.archived || !meta.member.is_some_and(|m| !m.chat && m.project == id) {
                continue;
            }
            if let Ok(entries) = store.entries(&thread) {
                result.extend(
                    answered(&thread, entries).filter(|a| a.asked_at >= project.created_at),
                );
            }
        }
        result.sort_by(|a, b| (&a.asked_at, &a.thread).cmp(&(&b.asked_at, &b.thread)));
        Ok(result)
    })
    .await
}

fn answered(thread: &str, entries: Vec<LedgerEntry>) -> impl Iterator<Item = ProjectAnswer> {
    let mut pending = HashMap::new();
    entries
        .into_iter()
        .filter_map(move |line| match line.event {
            ThreadEvent::Card {
                id,
                question,
                steps,
                approval,
                set,
                ..
            } => {
                pending.insert((line.worker, id), (line.at, question, steps, approval, set));
                None
            }
            ThreadEvent::CardAnswer { id, answer, auto } => {
                let (asked_at, question, steps, approval, set) =
                    pending.remove(&(line.worker, id.clone()))?;
                if auto || harness_core::session::dismissed(&answer) {
                    return None;
                }
                Some(ProjectAnswer {
                    thread: thread.to_owned(),
                    id,
                    asked_at,
                    answered_at: line.at,
                    question,
                    answer,
                    steps,
                    approval,
                    set,
                })
            }
            _ => None,
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(seq: u64, event: ThreadEvent) -> LedgerEntry {
        LedgerEntry {
            seq,
            at: format!("time-{seq}"),
            worker: None,
            event,
        }
    }

    fn ask(seq: u64, id: &str) -> LedgerEntry {
        entry(
            seq,
            ThreadEvent::Card {
                id: id.into(),
                question: format!("Question {id}"),
                options: vec![],
                plan_revision: None,
                steps: vec![],
                recommended: None,
                approval: None,
                set: None,
            },
        )
    }

    fn reply(seq: u64, id: &str, answer: &str, auto: bool) -> LedgerEntry {
        entry(
            seq,
            ThreadEvent::CardAnswer {
                id: id.into(),
                answer: answer.into(),
                auto,
            },
        )
    }

    #[test]
    fn only_manual_answers_survive_and_keep_the_original_question_time() {
        let entries = vec![
            ask(1, "a"),
            ask(2, "open"),
            ask(3, "auto"),
            ask(4, "closed"),
            reply(5, "auto", "Yes", true),
            reply(6, "closed", harness_core::session::DISMISSED, false),
            reply(7, "a", "No", false),
            reply(8, "a", "Yes", false),
        ];
        let found: Vec<_> = answered("worker", entries).collect();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].question, "Question a");
        assert_eq!(found[0].asked_at, "time-1");
        assert_eq!(found[0].answered_at, "time-7");
        assert_eq!(found[0].answer, "No");
    }
}
