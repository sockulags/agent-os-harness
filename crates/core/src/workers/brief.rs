use super::*;

/// The worker's first prompt: the beta's rules for every worker and for its role, then the
/// brief, so the rules reach any provider.
pub(super) fn worker_prompt(
    work_skill: &Path,
    role: Role,
    brief: &str,
    asks: bool,
) -> Result<String, String> {
    if work_skill.as_os_str().is_empty() {
        let review = if role == Role::Reviewer {
            " Explain findings by severity and end with APPROVED, CHANGES_REQUESTED or INCONCLUSIVE."
        } else {
            ""
        };
        return Ok(format!(
            "You are a {} worker. Stay within this brief and report the result to the main agent. {NEVER}{review}\n\n{brief}",
            role.name()
        ));
    }
    let read = |relative: &str| {
        mcp::read_playbook(work_skill, relative)
            .map_err(|reason| format!("cannot brief a {}: {reason}", role.name()))
    };
    let rules = read("worker.md")?;
    let mut role_rules = read(&format!("workers/{}.md", role.name()))?;
    if role == Role::Reviewer {
        role_rules.push_str("\nStart each finding on its own line with P1 for high priority, P2 for a required correction, or P3 for optional polish. End with CHANGES_REQUESTED for any P1 or P2, otherwise APPROVED. When a review cannot run, explain why and end with INCONCLUSIVE.");
    }
    // The user wants questions from workers to reach them on a card, as a coordinator relays them.
    let asking = if asks {
        "\n\nIn Harness, where the rules say to stop and report to your parent over a choice only the user can make (product behavior, a public interface, a new dependency, a system outside this repository), post the question with ask_user. The coordinator receives the answer. Continue unrelated work without waiting. Decide reversible details yourself."
    } else {
        ""
    };
    Ok(format!(
        "You are a {} worker in a Harness thread. Files the rules name under skills/work/ are read with the read_playbook tool of the MCP server named {}.{asking}\n\n{rules}\n\n{role_rules}\n\nYour brief follows.\n\n{brief}",
        role.name(),
        mcp::SERVER_NAME
    ))
}
