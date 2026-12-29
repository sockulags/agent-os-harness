use super::*;
use crate::ledger::{Followed, ThreadStore};
use harness_contracts::{Decision, FileDiff, Role, TaskLink};
use std::io::Write;

/// Repeatable random numbers, so a failure names a sequence that fails again.
struct Random(u64);

impl Random {
    fn below(&mut self, limit: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % limit as u64) as usize
    }

    fn pick<T: Copy>(&mut self, from: &[T]) -> T {
        from[self.below(from.len())]
    }

    fn maybe<T>(&mut self, value: T) -> Option<T> {
        (self.below(2) == 0).then_some(value)
    }

    fn revision(&mut self) -> Option<u64> {
        let revision = self.below(3) as u64 + 1;
        self.maybe(revision)
    }

    /// Few ids and few words, so that answers, retries and updates meet what they refer to.
    fn event(&mut self) -> ThreadEvent {
        let tool = self
            .pick(&["c1", "c2", "c3", "task:1", "task:2"])
            .to_owned();
        let worker = self.pick(&["w1", "w2", "w3"]).to_owned();
        let card = self
            .pick(&["card-question-1", "card-permission-1", "old", "plan"])
            .to_owned();
        let status = self
            .pick(&[
                "pending",
                "in_progress",
                "completed",
                "failed",
                "interrupted",
            ])
            .to_owned();
        let text = self
            .pick(&[
                "",
                " ",
                "It is done. More.",
                "First.\n\nWhich one? This one.",
            ])
            .to_owned();
        let diffs = vec![FileDiff {
            path: "a.rs".into(),
            added: 1,
            removed: 0,
            patch: "+x".into(),
        }];
        match self.below(27) {
            0..=2 => ThreadEvent::UserMessage {
                text,
                attachments: vec![],
            },
            3 | 4 => ThreadEvent::TurnEnded {
                stop_reason: self.pick(&["end_turn", "cancelled", "refusal"]).into(),
            },
            5 | 6 => ThreadEvent::AgentMessage { text },
            7 => ThreadEvent::AgentThought { text },
            8 => ThreadEvent::ToolCall {
                id: tool,
                title: text,
                kind: "read".into(),
                status,
                diffs,
            },
            9 | 10 => ThreadEvent::ToolCallUpdate {
                id: tool,
                status: self.maybe(status),
                title: self.maybe(text),
                diffs,
            },
            11 => ThreadEvent::ToolUse {
                tool: "delegate".into(),
                arguments: text.clone(),
                result: text,
            },
            12 | 13 => ThreadEvent::Subagent {
                id: tool,
                title: text,
            },
            14 => ThreadEvent::Gate {
                rule: self.pick(&["turn-end", "shell"]).into(),
                subject: text,
                decision: self.pick(&[
                    Decision::Allowed,
                    Decision::Blocked,
                    Decision::Refused,
                    Decision::Asked,
                ]),
                reason: self.pick(&["The change is not verified.", "No."]).into(),
            },
            15 => ThreadEvent::Error { message: text },
            16 => {
                let steps = if card == "plan" {
                    vec!["Build".into()]
                } else {
                    vec![]
                };
                ThreadEvent::Card {
                    plan_revision: self.revision(),
                    id: card,
                    question: text,
                    options: vec!["Allow".into(), "Refuse".into()],
                    recommended: None,
                    steps,
                    approval: None,
                    set: None,
                }
            }
            17 => ThreadEvent::CardAnswer {
                id: card,
                answer: self.pick(&["Allow", crate::run_gate::PLAN_RUN]).into(),
                auto: self.below(2) == 0,
            },
            18 => ThreadEvent::Plan {
                plan_revision: self.revision(),
                entries: vec!["Build".into(), "playbooks/bug-fix.md".into()],
                statuses: vec![status.clone(), status],
            },
            19 => ThreadEvent::TaskLinks {
                plan_revision: self.revision(),
                links: ["a", "b"]
                    .into_iter()
                    .map(|id| TaskLink {
                        take_over_from: self.maybe(worker.clone()),
                        id: id.into(),
                        text: "Build".into(),
                        depends_on: if id == "b" { vec!["a".into()] } else { vec![] },
                        status: self
                            .pick(&[None, Some("inProgress"), Some("completed")])
                            .map(str::to_owned),
                    })
                    .collect(),
            },
            20 | 21 => ThreadEvent::WorkerQueued {
                retry_of: self
                    .pick(&[None, Some("w1"), Some("w2")])
                    .map(str::to_owned),
                routing_reason: None,
                worker,
                role: Role::Builder,
                provider: "fake".into(),
                title: self.maybe("Build".into()),
                group: self.pick(&[None, Some("a"), Some("b")]).map(str::to_owned),
            },
            22 => ThreadEvent::WorkerStarted {
                worker,
                role: Role::Builder,
                provider: "fake".into(),
                model: None,
                model_set: true,
            },
            23 => ThreadEvent::WorkerFinished {
                worker,
                state: self.pick(&[WorkerState::Done, WorkerState::Failed, WorkerState::Stopped]),
                report: self.pick(&["Built", crate::session::ORPHAN_REPORT]).into(),
                files: vec![],
            },
            24 => ThreadEvent::RunEnded { run: "r".into() },
            25 => ThreadEvent::Steered {
                text,
                attachments: vec![],
            },
            _ => ThreadEvent::Usage {
                input_tokens: 1,
                output_tokens: 1,
            },
        }
    }
}

#[test]
fn a_followed_and_trimmed_ledger_gives_the_same_rows_as_a_full_replay() {
    let dir = tempfile::tempdir().unwrap();
    let store = ThreadStore::new(dir.path());
    let mut dropped = 0;
    for seed in 1..=300 {
        let mut random = Random(0x9e37_79b9_7f4a_7c15_u64.wrapping_mul(seed));
        let meta = store.create("t", "fake", None).unwrap().meta().clone();
        let path = dir.path().join(&meta.id).join("ledger.jsonl");
        let mut file = std::fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap();
        let mut followed = Followed::default();
        for seq in 1..=60 {
            let entry = LedgerEntry {
                seq,
                at: format!("2026-12-09T11:00:{seq:02}.000Z"),
                worker: random.pick(&[None, None, Some("w1")]).map(str::to_owned),
                event: random.event(),
            };
            let line = serde_json::to_string(&entry).unwrap() + "\n";
            match random.below(20) {
                // Harness closes halfway through a line and opens the thread again.
                0 => {
                    file.write_all(&line.as_bytes()[..random.below(line.len())])
                        .unwrap();
                    compare(&store, &meta, &mut followed, &mut random, seed);
                    store.open(&meta.id).unwrap();
                    compare(&store, &meta, &mut followed, &mut random, seed);
                    followed = Followed::default();
                }
                // The row is read while the line is being written.
                1 => {
                    let half = random.below(line.len());
                    file.write_all(&line.as_bytes()[..half]).unwrap();
                    compare(&store, &meta, &mut followed, &mut random, seed);
                    file.write_all(&line.as_bytes()[half..]).unwrap();
                }
                // One read covers several events.
                2 | 3 => {
                    file.write_all(line.as_bytes()).unwrap();
                    continue;
                }
                _ => file.write_all(line.as_bytes()).unwrap(),
            }
            compare(&store, &meta, &mut followed, &mut random, seed);
        }
        let all = store.entries(&meta.id).unwrap().len();
        dropped += all - followed.entries(&store, &meta.id).unwrap().len();
    }
    assert!(dropped > 3000, "only {dropped} entries left out");
}

fn compare(
    store: &ThreadStore,
    meta: &ThreadMeta,
    followed: &mut Followed,
    random: &mut Random,
    seed: u64,
) {
    let all = store.entries(&meta.id).unwrap();
    let kept = followed.entries(store, &meta.id).unwrap();
    let mut meta = meta.clone();
    meta.done_through = random.maybe(all.last().map_or(0, |entry| entry.seq));
    for revision in 0..4 {
        for running in [true, false] {
            assert_eq!(
                row(meta.clone(), kept, revision, running, ""),
                row(meta.clone(), &all, revision, running, ""),
                "sequence {seed} after {:?}",
                all.last()
            );
        }
    }
    followed.trim(trim);
}
