use super::*;
use harness_acp::tasks::TASK;
use harness_contracts::{MediaFile, MediaKind};

impl Fold {
    pub(super) fn take(&mut self, mut event: ThreadEvent, at: &str) {
        if matches!(
            event,
            ThreadEvent::UserMessage { .. } | ThreadEvent::TurnEnded { .. }
        ) {
            self.drop_finished_tasks();
        }
        // Pre-0.9.2 streams sometimes split one answer at a progress update.
        let resume = std::mem::replace(
            &mut self.progress,
            matches!(
                event,
                ThreadEvent::Context { .. }
                    | ThreadEvent::ToolCallUpdate { .. }
                    | ThreadEvent::Plan { .. }
            ),
        );
        if resume
            && let ThreadEvent::AgentMessage { text } = &event
            && let Some(ThreadItem::Agent {
                text: previous,
                media,
                ..
            }) = self.items.last_mut()
            && media.is_empty()
            && !previous.is_empty()
        {
            previous.push_str(text);
            return;
        }
        // The coordinator receives an answered card in its next prompt. The
        // human already has the answer on the card. Keep the delivery in the
        // ledger, but don't render it again as a second user message.
        if let ThreadEvent::UserMessage { text, attachments }
        | ThreadEvent::Steered { text, attachments } = &mut event
            && !self.relays.is_empty()
        {
            if let Some(i) = self.relays.iter().position(|s| s == text) {
                self.relays.remove(i);
                text.clear();
                if attachments.is_empty() {
                    if matches!(event, ThreadEvent::UserMessage { .. }) {
                        self.turn_start = Some(at.into());
                        self.turn_tokens = (0, 0);
                    }
                    return;
                }
            } else {
                self.relays.clear();
            }
        }
        let at = at.to_owned();
        let item = match event {
            ThreadEvent::SideQuestion { worker, text } => ThreadItem::Aside {
                worker,
                question: text,
                answer: None,
                at,
            },
            ThreadEvent::UserMessage { text, attachments } => {
                self.turn_start = Some(at.clone());
                self.turn_tokens = (0, 0);
                ThreadItem::User {
                    text,
                    attachments: with_shapes(attachments),
                    at,
                    steered: false,
                }
            }
            ThreadEvent::Steered { text, attachments } => ThreadItem::User {
                text,
                attachments: with_shapes(attachments),
                at,
                steered: true,
            },
            ThreadEvent::AgentMessage { text } => ThreadItem::Agent {
                text,
                at,
                media: Vec::new(),
                diffs: Vec::new(),
            },
            ThreadEvent::Render { id, title, height } => ThreadItem::Render {
                id,
                title,
                height,
                at,
            },
            ThreadEvent::RenderLog { .. } => return,
            ThreadEvent::Media { groups } => match turn::last_media(&mut self.items) {
                Some(media) => {
                    media.extend(groups);
                    return;
                }
                None => ThreadItem::Agent {
                    text: String::new(),
                    at,
                    media: groups,
                    diffs: Vec::new(),
                },
            },
            ThreadEvent::AgentThought { text } => ThreadItem::Thought { text },
            ThreadEvent::ToolCall {
                id,
                title,
                kind,
                status,
                diffs,
            } => {
                self.helper_status(&id, Some(&status));
                ThreadItem::Tool {
                    id,
                    title,
                    kind,
                    status,
                    diffs,
                }
            }
            ThreadEvent::Subagent { id, title } => {
                self.subagents.retain(|helper| helper.id != id);
                let status = if id.starts_with(TASK) {
                    SubagentStatus::InProgress
                } else {
                    SubagentStatus::Pending
                };
                self.subagents.push(SubagentRow { id, title, status });
                return;
            }
            ThreadEvent::ToolCallUpdate {
                id,
                status,
                title,
                diffs,
            } => {
                self.helper_status(&id, status.as_deref());
                if id.starts_with(TASK) {
                    return;
                }
                let earlier = self
                    .items
                    .iter_mut()
                    .rev()
                    .flat_map(|item| match item {
                        ThreadItem::Activity { steps, .. } => steps.iter_mut().rev().collect(),
                        other => vec![other],
                    })
                    .find_map(|item| match item {
                        ThreadItem::Tool {
                            id: known,
                            title: known_title,
                            status: known_status,
                            diffs: known_diffs,
                            ..
                        } if *known == id => Some((known_title, known_status, known_diffs)),
                        _ => None,
                    });
                match earlier {
                    Some((known_title, known_status, known_diffs)) => {
                        if let Some(title) = title {
                            *known_title = title;
                        }
                        if let Some(status) = status {
                            *known_status = status;
                        }
                        // An update with content replaces the call's content (ACP).
                        if !diffs.is_empty() {
                            *known_diffs = diffs;
                        }
                        return;
                    }
                    None => ThreadItem::Tool {
                        id,
                        title: title.unwrap_or_default(),
                        kind: String::new(),
                        status: status.unwrap_or_default(),
                        diffs,
                    },
                }
            }
            ThreadEvent::Plan { .. } => return,
            ThreadEvent::Gate {
                decision: Decision::Blocked,
                ..
            } => return,
            ThreadEvent::Gate {
                rule,
                subject,
                decision,
                reason,
            } => ThreadItem::Gate {
                rule,
                subject,
                decision,
                reason,
            },
            ThreadEvent::ToolUse {
                tool,
                arguments,
                result,
            } => ThreadItem::HarnessTool {
                tool,
                arguments,
                result,
            },
            ThreadEvent::StageBegun {
                run,
                journey,
                stage,
            } => ThreadItem::Stage {
                run,
                journey,
                stage,
            },
            ThreadEvent::RunEnded { run } => ThreadItem::RunEnded { run },
            ThreadEvent::Card {
                id,
                question,
                options,
                recommended,
                steps,
                approval,
                set,
                ..
            } => ThreadItem::Card {
                id,
                question,
                options,
                answer: None,
                dismissed: false,
                at: at.to_owned(),
                recommended,
                steps,
                auto: false,
                approval,
                set,
            },
            ThreadEvent::CardAnswer {
                id,
                answer,
                auto: by_harness,
            } => {
                for item in self.items.iter_mut() {
                    if let ThreadItem::Card {
                        id: known,
                        question,
                        set,
                        answer: slot,
                        dismissed,
                        auto,
                        ..
                    } = item
                        && *known == id
                    {
                        *dismissed = crate::session::dismissed(&answer);
                        *slot = Some(answer.clone());
                        *auto = by_harness;
                        if !*dismissed && !by_harness {
                            self.relays.push(crate::session::cards::relay(
                                question,
                                set.is_some(),
                                &answer,
                            ));
                        }
                    }
                }
                return;
            }
            ThreadEvent::Compacted { provider, auto } => ThreadItem::Compacted { provider, auto },
            ThreadEvent::TurnEnded { stop_reason } => {
                let millis = |time: &str| crate::clock::parse_utc_millis(time);
                let seconds = self
                    .turn_start
                    .take()
                    .and_then(|start| Some(millis(&at)?.saturating_sub(millis(&start)?) / 1000));
                let (input_tokens, output_tokens) = std::mem::take(&mut self.turn_tokens);
                self.turn_stats.push_back(TurnStats {
                    seconds,
                    input_tokens,
                    output_tokens,
                });
                ThreadItem::TurnEnded { stop_reason }
            }
            ThreadEvent::Usage {
                input_tokens,
                output_tokens,
            } => {
                self.input_tokens += input_tokens;
                self.output_tokens += output_tokens;
                self.turn_tokens.0 += input_tokens;
                self.turn_tokens.1 += output_tokens;
                return;
            }
            ThreadEvent::Error { message } => ThreadItem::Error { message },
            ThreadEvent::SettingChanged { change } => {
                if let Some(undone) = change.undoes {
                    for item in &mut self.items {
                        if let ThreadItem::Setting {
                            change: earlier,
                            undone_by,
                        } = item
                            && earlier.id == undone
                        {
                            *undone_by = Some(change.id);
                        }
                    }
                }
                ThreadItem::Setting {
                    change,
                    undone_by: None,
                }
            }
            ThreadEvent::MainAgentChanged { from, to } => ThreadItem::AgentChanged { from, to },
            ThreadEvent::SessionStarted { .. }
            | ThreadEvent::TaskLinks { .. }
            | ThreadEvent::Context { .. }
            | ThreadEvent::WorkerQueued { .. }
            | ThreadEvent::WorkerStarted { .. }
            | ThreadEvent::WorkerFinished { .. } => return,
        };
        self.push(item);
    }
}

/// A queue entry still needs edit and withdrawal controls. Only replace its
/// preview when there is a matching answered card in this very thread.
pub fn answer_previews(view: &mut ThreadView) {
    fn collect(items: &[ThreadItem], answers: &mut Vec<String>) {
        for item in items {
            match item {
                ThreadItem::Card {
                    question,
                    set,
                    answer: Some(answer),
                    dismissed: false,
                    auto: false,
                    ..
                } => answers.push(crate::session::cards::relay(
                    question,
                    set.is_some(),
                    answer,
                )),
                ThreadItem::Turn { items, .. } => collect(items, answers),
                _ => {}
            }
        }
    }
    if view.queued.is_empty() {
        return;
    }
    let mut answers = Vec::new();
    collect(&view.items, &mut answers);
    for text in &mut view.queued {
        if answers.contains(text) {
            *text = "Answer queued for the main agent".into();
        }
    }
}

/// Messages sent before Harness kept the size of a picture.
fn with_shapes(mut files: Vec<MediaFile>) -> Vec<MediaFile> {
    for file in &mut files {
        if file.shape.is_none() && file.kind == MediaKind::Image {
            file.shape = crate::media::shape(std::path::Path::new(&file.path));
        }
    }
    files
}
