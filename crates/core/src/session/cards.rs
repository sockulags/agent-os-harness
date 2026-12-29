use super::*;

/// Closing a question without answering never grants permission.
pub const DISMISSED: &str = "The user closed this question without answering. Nothing was approved. Leave dependent work on hold.";

/// Also knows the texts older versions wrote into saved threads.
pub fn dismissed(answer: &str) -> bool {
    answer == DISMISSED
        || answer
            == "Lucas closed this question without answering. Nothing was approved. Leave dependent work on hold."
        || answer
            == "Lucas closed this question without answering. Go on with your own best judgment."
}

const PERMISSION: &str = "card-permission-";
const QUESTION: &str = "card-question-";

pub(crate) fn permission(id: &str, options: &[String]) -> bool {
    // Older ledgers have no kind in the id. Treat ambiguous approvals as expired.
    id.starts_with(PERMISSION) || (!id.starts_with(QUESTION) && options == ["Allow", "Refuse"])
}

/// A permission nobody answered. Only the turn that asked can take the answer.
pub(crate) fn expired(item: &harness_contracts::ThreadItem) -> bool {
    matches!(item, harness_contracts::ThreadItem::Card { id, options, answer: None, .. } if permission(id, options))
}

pub(crate) fn visible(
    item: &harness_contracts::ThreadItem,
    plan: Option<&str>,
    running: bool,
) -> bool {
    match item {
        harness_contracts::ThreadItem::Card {
            id,
            options,
            steps,
            answer: None,
            ..
        } => {
            (steps.is_empty() || plan == Some(id.as_str())) && (running || !permission(id, options))
        }
        _ => true,
    }
}

pub(crate) fn relay(question: &str, several: bool, answer: &str) -> String {
    if several {
        return format!("My answers to your questions ({question}):\n\n{answer}");
    }
    format!("My answer to your question \"{question}\": {answer}")
}

impl Cards {
    pub(super) fn expire_permissions(&self) {
        let ids = lock(&self.pending)
            .iter()
            .filter(|(_, card)| {
                card.permission && card.sender.as_ref().is_none_or(oneshot::Sender::is_closed)
            })
            .map(|(id, _)| id.clone())
            .collect::<Vec<_>>();
        for id in ids {
            self.dismiss(&id);
        }
    }

    // Restore only outstanding questions. Their replies go to the coordinator after restart.
    pub(super) fn restore(&self, entries: &[LedgerEntry], current_plan: Option<&str>) {
        let mut pending = lock(&self.pending);
        for entry in entries {
            match &entry.event {
                ThreadEvent::Card {
                    id,
                    question,
                    options,
                    steps,
                    plan_revision,
                    set,
                    ..
                } => {
                    if !steps.is_empty() && current_plan != Some(id.as_str()) {
                        continue;
                    }
                    pending.insert(
                        id.clone(),
                        PendingCard {
                            permission: permission(id, options),
                            question: question.clone(),
                            several: set.is_some(),
                            sender: None,
                            plan_revision: *plan_revision,
                        },
                    );
                }
                ThreadEvent::CardAnswer { id, .. } => {
                    pending.remove(id);
                }
                _ => {}
            }
        }
        self.next.store(entries.len() as u64 + 1, Ordering::SeqCst);
    }

    fn dismiss(&self, id: &str) {
        self.answer(id, DISMISSED);
    }

    fn answer(&self, id: &str, answer: &str) -> Answered {
        let Some(card) = lock(&self.pending).remove(id) else {
            // A second click or a stale notification cannot start another turn.
            return Answered::Delivered;
        };
        // A permission belongs only to the waiting tool call. Never replay it as a new prompt.
        let expired =
            card.permission && card.sender.as_ref().is_none_or(oneshot::Sender::is_closed);
        let answer = if expired
            || (answer == PLAN_RUN
                && card.plan_revision.is_some_and(|revision| {
                    !self
                        .approve_plan
                        .get()
                        .is_some_and(|approve| approve(revision))
                })) {
            DISMISSED
        } else {
            answer
        };
        (self.record)(ThreadEvent::CardAnswer {
            id: id.to_owned(),
            answer: answer.to_owned(),
            auto: expired,
        });
        if card
            .sender
            .is_some_and(|sender| sender.send(answer.to_owned()).is_ok())
            || card.permission
            || dismissed(answer)
        {
            Answered::Delivered
        } else {
            Answered::AsMessage(relay(&card.question, card.several, answer))
        }
    }
}

impl Asker for Arc<Cards> {
    fn ask(&self, question: String, options: Vec<String>) -> AskFuture {
        let permission = options == ["Allow", "Refuse"];
        self.publish(
            CardRequest {
                question,
                options,
                ..CardRequest::default()
            },
            permission,
        )
    }

    fn ask_card(&self, card: CardRequest) -> AskFuture {
        let permission = card.approval.is_some();
        self.publish(card, permission)
    }
}

impl Cards {
    fn publish(&self, card: CardRequest, permission: bool) -> AskFuture {
        let CardRequest {
            question,
            options,
            recommended,
            steps,
            plan_revision,
            approval,
            set,
        } = card;
        if plan_revision.is_some() {
            // A notification about a superseded plan cannot approve its replacement.
            let previous: Vec<_> = lock(&self.pending)
                .iter()
                .filter(|(_, pending)| pending.plan_revision.is_some())
                .map(|(id, _)| id.clone())
                .collect();
            for id in previous {
                self.dismiss(&id);
            }
        }
        let id = format!(
            "{}{}-{}",
            if permission { PERMISSION } else { QUESTION },
            crate::clock::now_utc(),
            self.next.fetch_add(1, Ordering::SeqCst)
        );
        let (sender, receiver) = oneshot::channel();
        self.pending
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(
                id.clone(),
                PendingCard {
                    permission,
                    question: question.clone(),
                    several: set.is_some(),
                    sender: Some(sender),
                    plan_revision,
                },
            );
        (self.record)(ThreadEvent::Card {
            plan_revision,
            id,
            question,
            options,
            recommended,
            steps,
            approval,
            set,
        });
        // A card left unanswered when the thread closes reads as no.
        Box::pin(async move { receiver.await.unwrap_or_default() })
    }
}

/// Answers a card the agent or the gate is waiting on.
#[derive(Clone)]
pub struct CardAnswerer(pub(super) Arc<Cards>);

impl CardAnswerer {
    /// Snapshot the cards already visible without reading the whole thread on every update.
    pub fn pending_ids(&self) -> std::collections::HashSet<String> {
        lock(&self.0.pending).keys().cloned().collect()
    }

    pub fn answer(&self, id: &str, answer: &str) -> Answered {
        self.0.answer(id, answer)
    }

    /// Release pending tool calls without granting the requested permission.
    pub fn interrupt(&self) {
        let ids = lock(&self.0.pending)
            .iter()
            .filter(|(_, card)| {
                card.sender
                    .as_ref()
                    .is_some_and(|sender| !sender.is_closed())
            })
            .map(|(id, _)| id.clone())
            .collect::<Vec<_>>();
        for id in ids {
            self.dismiss(&id);
        }
    }

    pub fn dismiss(&self, id: &str) {
        self.0.dismiss(id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_dismissals_still_count_as_unanswered() {
        assert!(dismissed(DISMISSED));
        assert!(!dismissed("Allow"));
        assert!(dismissed(
            "Lucas closed this question without answering. Nothing was approved. Leave dependent work on hold."
        ));
        assert!(dismissed(
            "Lucas closed this question without answering. Go on with your own best judgment."
        ));
    }

    fn setup() -> (Arc<Cards>, Arc<Mutex<Vec<LedgerEntry>>>) {
        let events = Arc::new(Mutex::new(Vec::new()));
        let log = Arc::clone(&events);
        let cards = Arc::new(Cards {
            record: Arc::new(move |event| {
                let mut entries = lock(&log);
                let seq = entries.len() as u64 + 1;
                entries.push(LedgerEntry {
                    seq,
                    at: String::new(),
                    worker: None,
                    event,
                });
            }),
            pending: Mutex::default(),
            next: AtomicU64::new(1),
            approve_plan: std::sync::OnceLock::new(),
        });
        (cards, events)
    }

    fn permission(cards: &Arc<Cards>) -> AskFuture {
        cards.ask(
            "Allow this command?".into(),
            vec!["Allow".into(), "Refuse".into()],
        )
    }

    #[tokio::test]
    async fn stale_permission_does_not_start_a_turn_or_approve_the_next_call() {
        let (cards, events) = setup();
        let reply = CardAnswerer(cards.clone());
        drop(permission(&cards));
        let stale = reply.pending_ids().into_iter().next().unwrap();
        let live = permission(&cards);
        assert_eq!(reply.answer(&stale, "Allow"), Answered::Delivered);
        assert!(matches!(&lock(&events).last().unwrap().event,
            ThreadEvent::CardAnswer { id, answer, .. } if id == &stale && answer == DISMISSED));
        assert_eq!(reply.answer(&stale, "Allow"), Answered::Delivered);
        let current = reply.pending_ids().into_iter().next().unwrap();
        assert_ne!(current, stale);
        assert_eq!(reply.answer(&current, "Refuse"), Answered::Delivered);
        assert_eq!(live.await, "Refuse");
        assert_eq!(lock(&events).len(), 4);
    }

    #[test]
    fn restart_expires_permission_but_preserves_late_questions() {
        let (cards, events) = setup();
        drop(permission(&cards));
        let approval = CardAnswerer(cards.clone())
            .pending_ids()
            .into_iter()
            .next()
            .unwrap();
        drop(cards.ask_card(CardRequest {
            question: "Worker asks whether to continue?".into(),
            options: vec!["Allow".into(), "Refuse".into()],
            ..CardRequest::default()
        }));
        let (restored, recorded) = setup();
        restored.restore(&lock(&events), None);
        let reply = CardAnswerer(restored);
        assert_eq!(reply.answer(&approval, "Allow"), Answered::Delivered);
        assert!(matches!(&lock(&recorded)[0].event,
            ThreadEvent::CardAnswer { answer, .. } if answer == DISMISSED));
        let ordinary = reply.pending_ids().into_iter().next().unwrap();
        assert!(
            matches!(reply.answer(&ordinary, "Allow"), Answered::AsMessage(message)
            if message.contains("Worker asks") && message.contains("Allow"))
        );
    }

    #[test]
    fn legacy_approval_cannot_start_a_new_turn() {
        let (cards, events) = setup();
        drop(permission(&cards));
        let mut entries = lock(&events);
        let ThreadEvent::Card { id, .. } = &mut entries[0].event else {
            unreachable!()
        };
        *id = "card-123-1".into();
        let (restored, recorded) = setup();
        restored.restore(&entries, None);
        assert_eq!(restored.answer("card-123-1", "Allow"), Answered::Delivered);
        assert!(matches!(&lock(&recorded)[0].event,
            ThreadEvent::CardAnswer { answer, .. } if answer == DISMISSED));
    }

    #[test]
    fn a_set_answered_after_a_restart_keeps_every_question_with_its_answer() {
        let (cards, events) = setup();
        let ask =
            serde_json::json!({"questions": [{"question": "Where?"}, {"question": "How many?"}]});
        drop(cards.ask_card(CardRequest::asked(&ask, None).unwrap()));
        let (restored, _) = setup();
        restored.restore(&lock(&events), None);
        let id = lock(&restored.pending).keys().next().unwrap().clone();
        assert_eq!(
            restored.answer(&id, "Where?\nHere\n\nHow many?\nTen"),
            Answered::AsMessage(
                "My answers to your questions (2 questions, first: Where?):\n\nWhere?\nHere\n\nHow many?\nTen".into()
            )
        );
    }

    #[test]
    fn unanswered_ordinary_prompt_keeps_the_late_reply() {
        let (cards, _) = setup();
        drop(cards.ask("Which branch?".into(), vec!["main".into()]));
        let reply = CardAnswerer(cards);
        let id = reply.pending_ids().into_iter().next().unwrap();
        assert!(
            matches!(reply.answer(&id, "main"), Answered::AsMessage(message)
            if message.contains("Which branch?") && message.contains("main"))
        );
    }
}
