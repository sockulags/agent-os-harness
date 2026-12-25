//! Effective permissions for commands the provider presents to Harness.
use super::shell::Commands;
use super::*;
use harness_contracts::{
    Approval, ApprovalAction, ApprovalReason, COMMAND_START, CommandAccess, CommandCategory,
    CommandPattern, CommandPermission as Policy, command_patterns,
};
use std::collections::BTreeMap;
use std::sync::LazyLock;

struct Rule {
    pattern: CommandPattern,
    regex: Regex,
}

fn builtin(pattern: &str) -> Regex {
    RegexBuilder::new(pattern)
        .case_insensitive(true)
        .build()
        .expect("built-in command permission pattern")
}

static RULES: LazyLock<Vec<Rule>> = LazyLock::new(|| {
    command_patterns()
        .into_iter()
        .map(|pattern| {
            let regex = if pattern.category == CommandCategory::Database {
                builtin(pattern.expression)
            } else {
                // Include commands inside common shell loops and quoted shell wrappers.
                let start = format!(r"{COMMAND_START}(?:(?:do|then|else|if|command|exec)\s+)*");
                let expression = pattern
                    .expression
                    .replace(
                        r"git(?:\s+-C\s+\S+)?",
                        r#"git(?:\.exe)?(?:\s+-C\s+(?:"[^"]+"|'[^']+'|\S+))*"#,
                    )
                    .replace(
                        r"gh\s+",
                        r#"gh(?:\.exe)?(?:\s+(?:-R|--repo)(?:\s+|=)(?:"[^"]+"|'[^']+'|\S+))?\s+"#,
                    );
                builtin(&format!("{start}{expression}"))
            };
            Rule { pattern, regex }
        })
        .collect()
});

static FORCE: LazyLock<Regex> =
    LazyLock::new(|| builtin(r"(?:--force\b|--mirror\b|\s-[a-z]*f[a-z]*\b|\s\+\S)"));

impl Rule {
    fn matches(&self, commands: &Commands) -> bool {
        commands.any(|command| self.matches_text(command))
    }

    fn matches_text(&self, command: &str) -> bool {
        use CommandCategory::*;
        match self.pattern.category {
            GitPush | ForcePush => self.regex.find_iter(command).any(|hit| {
                // Classify each push separately, even in a single permission request.
                let tail = command[hit.end()..]
                    .split([';', '&', '|', '\n', '`'])
                    .next()
                    .unwrap_or_default();
                FORCE.is_match(tail) == (self.pattern.category == ForcePush)
            }),
            _ => self.regex.is_match(command),
        }
    }

    fn inherited(&self, settings: &GateSettings) -> Policy {
        if self
            .pattern
            .previous
            .as_ref()
            .is_some_and(|p| settings.confirm_patterns.contains(p))
        {
            Policy::Ask
        } else {
            Policy::Allow
        }
    }
}

pub(super) fn category_key(category: CommandCategory) -> String {
    let name = serde_json::to_value(category).expect("a command category is a string");
    format!("gate.permissions.{}", name.as_str().unwrap())
}

pub(crate) fn command_access(settings: &GateSettings, locked: &[String]) -> Vec<CommandAccess> {
    let mut rows = BTreeMap::new();
    for rule in RULES.iter() {
        let category = rule.pattern.category;
        let inherited = Some(rule.inherited(settings));
        let row = rows.entry(category).or_insert_with(|| {
            let key = category_key(category);
            CommandAccess {
                category,
                inherited,
                selected: settings.permissions.get(&category).copied(),
                locked: locked
                    .iter()
                    .any(|lock| key == *lock || key.starts_with(&format!("{lock}."))),
            }
        });
        if row.inherited != inherited {
            row.inherited = None;
        }
    }
    rows.into_values().collect()
}

// The worker's own restrictions always remain in force. A user denial can only tighten them.
pub(crate) fn denied_category(settings: &GateSettings, command: &str) -> Option<String> {
    let commands = Commands::read(command);
    RULES
        .iter()
        .find(|rule| {
            settings.permissions.get(&rule.pattern.category) == Some(&Policy::Deny)
                && rule.matches(&commands)
        })
        .map(|rule| {
            format!(
                "Denied by {} in Settings. Do not retry this action another way.",
                category_key(rule.pattern.category)
            )
        })
}

/// Everything the command does that Harness has a rule for, whatever the rules say.
fn effects(command: &str) -> Vec<CommandCategory> {
    let commands = Commands::read(command);
    let found: std::collections::BTreeSet<_> = RULES
        .iter()
        .filter(|rule| rule.matches(&commands))
        .map(|rule| rule.pattern.category)
        .collect();
    found.into_iter().collect()
}

impl RunGate {
    /// An Allow applies only to its own category. Another category in the same shell
    /// request or an additional user pattern can still require approval.
    pub fn confirmation_for(&self, command: &str) -> Option<String> {
        self.confirmation(command).map(|why| match why {
            ApprovalReason::Category { category } => category_key(category),
            ApprovalReason::Pattern { pattern } => pattern,
            ApprovalReason::AskMe | ApprovalReason::OwnFile | ApprovalReason::ProjectChat => {
                unreachable!("only a rule for commands asks here")
            }
        })
    }

    fn confirmation(&self, command: &str) -> Option<ApprovalReason> {
        let settings = &self.config.settings;
        let commands = Commands::read(command);
        for rule in RULES.iter() {
            let category = rule.pattern.category;
            let policy = settings
                .permissions
                .get(&category)
                .copied()
                .unwrap_or_else(|| rule.inherited(settings));
            if policy == Policy::Ask && rule.matches(&commands) {
                return Some(ApprovalReason::Category { category });
            }
        }
        self.patterns
            .iter()
            .find(|pattern| {
                !RULES
                    .iter()
                    .any(|rule| rule.pattern.previous.as_deref() == Some(pattern.as_str()))
                    && commands.any(|command| pattern.is_match(command))
            })
            .map(|pattern| ApprovalReason::Pattern {
                pattern: pattern.as_str().to_owned(),
            })
    }
}

impl HubInner {
    pub(super) async fn command(
        self: Arc<Self>,
        command: String,
        title: Option<String>,
        purpose: Option<String>,
    ) -> GateDecision {
        let subject = permission::subject(command, title);
        let (trust, denial, confirmation) = {
            let gate = self.lock();
            if gate.state.user_paused == Some(true) {
                return GateDecision::Refuse {
                    reason: "The user paused this thread.".into(),
                };
            }
            (
                gate.trust(),
                denied_category(&gate.config.settings, &subject),
                gate.confirmation(&subject),
            )
        };
        if let Some(reason) = denial {
            (self.record)(gate_event(
                "command-permission",
                &subject,
                Decision::Refused,
                &reason,
            ));
            return GateDecision::Refuse { reason };
        }
        let why = match (trust, confirmation) {
            (Trust::Full, _) | (Trust::Standard, None) => return GateDecision::Allow,
            (Trust::Standard, Some(why)) => why,
            (Trust::Ask, _) => ApprovalReason::AskMe,
        };
        let effects = effects(&subject);
        let project = effects
            .contains(&CommandCategory::ForcePush)
            .then(|| self.lock().project.clone());
        let approval = Approval {
            action: ApprovalAction::Command,
            overwrites: project.and_then(|project| overwrites::overwrites(&project, &subject)),
            effects,
            subject: subject.clone(),
            why,
            purpose,
        };
        self.confirm(subject, approval).await
    }
}

impl RunHub {
    pub(crate) async fn check_command(&self, command: String) -> GateDecision {
        self.0.clone().command(command, None, None).await
    }
}
