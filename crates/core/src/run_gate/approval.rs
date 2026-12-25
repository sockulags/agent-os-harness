//! The question before something the agent may not do on its own.
use super::*;
use harness_contracts::{Approval, ApprovalAction, ApprovalReason};

const ALLOW: &str = "Allow";
/// Not a no: the user wants the checks and the review to be done first.
const LATER: &str = "Not until the checks are done";
/// An agent's explanation is a sentence. A longer one would push the command out of sight.
const PURPOSE: usize = 300;

/// What the agent says the command is for, when its tool call carries a description.
pub(super) fn purpose(fields: &acp::ToolCallUpdateFields) -> Option<String> {
    let text = fields.raw_input.as_ref()?.get("description")?.as_str()?;
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let short: String = line.chars().take(PURPOSE).collect();
    match line.chars().count() {
        0 => None,
        count if count > PURPOSE => Some(format!("{short}…")),
        _ => Some(short),
    }
}

/// The question as one line of text, for notifications and for what the agent hears later.
fn question(approval: &Approval) -> String {
    let subject = &approval.subject;
    match (approval.action, &approval.why) {
        (ApprovalAction::Command, _) => format!("The agent wants to run `{subject}`. Allow it?"),
        (ApprovalAction::Files, ApprovalReason::OwnFile) => format!(
            "The agent wants to change Harness's own file {subject}. This can loosen its permissions. Allow it?"
        ),
        (ApprovalAction::Files, _) => {
            format!("The agent wants to change files: {subject}. Allow it?")
        }
        (ApprovalAction::Tool, _) => format!("The agent wants to use `{subject}`. Allow it?"),
    }
}

fn reason(approval: &Approval) -> String {
    match &approval.why {
        ApprovalReason::Category { category } => {
            format!(
                "Confirmation required by {}",
                commands::category_key(*category)
            )
        }
        ApprovalReason::Pattern { pattern } => format!("Confirmation required by {pattern}"),
        ApprovalReason::OwnFile => {
            "Harness's own files change only with the user's approval".to_owned()
        }
        ApprovalReason::ProjectChat => {
            "A project's chat leaves changes to its threads. Start or message a thread for this"
                .to_owned()
        }
        ApprovalReason::AskMe => match approval.action {
            ApprovalAction::Command => "The thread asks before every command.".to_owned(),
            ApprovalAction::Files => "the thread's trust level asks before every change".to_owned(),
            ApprovalAction::Tool => {
                "The thread asks before every tool that may change something.".to_owned()
            }
        },
    }
}

impl HubInner {
    /// Spec 47: at trust level ask, a change the run rules allow still waits for the user.
    pub(super) fn change_with_trust(
        self: Arc<Self>,
        paths: &[PathBuf],
        subject: String,
    ) -> GateFuture {
        let decision = self.change(paths, &subject);
        if decision != GateDecision::Allow {
            return Box::pin(async move { decision });
        }
        let ask = |subject, why| Approval {
            action: ApprovalAction::Files,
            subject,
            effects: Vec::new(),
            why,
            purpose: None,
            overwrites: None,
        };
        let own_file = self.lock().own_file(paths);
        if let Some(path) = own_file {
            let approval = ask(path.display().to_string(), ApprovalReason::OwnFile);
            return Box::pin(self.confirm(subject, approval));
        }
        let why = {
            let gate = self.lock();
            match gate.trust() {
                Trust::Ask => ApprovalReason::AskMe,
                Trust::Standard if gate.beyond_chat(paths) => ApprovalReason::ProjectChat,
                Trust::Standard | Trust::Full => return Box::pin(async move { decision }),
            }
        };
        let approval = ask(subject.clone(), why);
        Box::pin(self.confirm(subject, approval))
    }

    /// `subject` names the action in the thread's record.
    pub(super) async fn confirm(
        self: Arc<Self>,
        subject: String,
        approval: Approval,
    ) -> GateDecision {
        let reason = reason(&approval);
        (self.record)(gate_event("confirm", &subject, Decision::Asked, &reason));
        let answer = self
            .asker
            .ask_card(CardRequest {
                question: question(&approval),
                options: vec![ALLOW.into(), "Refuse".into()],
                approval: Some(approval),
                ..CardRequest::default()
            })
            .await;
        if answer == ALLOW {
            (self.record)(gate_event(
                "confirm",
                &subject,
                Decision::Allowed,
                "The user said yes",
            ));
            GateDecision::Allow
        } else {
            let reason = if answer == LATER {
                "Not yet. The user wants the checks and the review finished first. Wait for them, do not do it another way, then ask again and say how they went."
            } else {
                "The user did not allow this. Do not do it another way; say what you wanted to do and why."
            }
            .to_owned();
            (self.record)(gate_event("confirm", &subject, Decision::Refused, &reason));
            GateDecision::Refuse { reason }
        }
    }
}
