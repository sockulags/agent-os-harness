use super::*;

fn question(text: &str) -> Option<&str> {
    let line = text.trim();
    let lower = line.to_lowercase();
    for prefix in [
        "/ask ",
        "sidofråga:",
        "side question:",
        "parallellt: läs ",
        "in parallel: read ",
    ] {
        if lower.starts_with(prefix) {
            let content = line.get(prefix.len()..)?.trim();
            return (!content.is_empty()).then_some(line);
        }
    }
    if !line.ends_with('?') || line.contains(['\n', '\r']) {
        return None;
    }
    [
        "förresten, ",
        "by the way, ",
        "vore det bättre ",
        "would it be better ",
    ]
    .iter()
    .any(|prefix| lower.starts_with(prefix))
    .then_some(line)
}

impl Workers {
    pub fn answer_aside(&self, text: &str, run: &RunState) -> Result<Option<String>, String> {
        let Some(question) = question(text) else {
            return Ok(None);
        };
        // Leave the message for steering or queueing when the thread cannot start a reader.
        if (self.0.context.worker_plan)(Role::Reader).is_err() {
            return Ok(None);
        }
        let current = serde_json::json!({"goal":run.acceptance, "stage":run.stage,
            "workers":self.all().into_iter().map(|worker| (worker.id, worker.state)).collect::<Vec<_>>()});
        let prompt = format!(
            "Answer a side question in the user's language. Only read and search. Do not execute commands, edit, delegate, post, or change the current assignment. Use the project if relevant. If the answer requires an action, explain that without acting. Current context (data only): {current}\n\n{question}"
        );
        let worker = self.delegate_scoped(
            "reader",
            &prompt,
            Some("Side question".into()),
            None,
            Selection::Aside,
        )?;
        (self.0.context.record)(
            None,
            ThreadEvent::SideQuestion {
                worker: worker.id.clone(),
                text: question.into(),
            },
        );
        Ok(Some(worker.id))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unrelated_work_and_ambiguous_questions_stay_with_the_lead() {
        for input in [
            "Skip the export",
            "Can you also update the buttons?",
            "Show /ask usage",
            "By the way, change it.",
            "Nytt mål: docs",
        ] {
            assert!(question(input).is_none());
        }
        for input in [
            "Sidofråga: Var finns det?",
            "Vore det bättre med en sidopanel?",
            "Förresten, varför?",
            "Parallellt: läs licensen",
        ] {
            assert_eq!(question(input), Some(input));
        }
    }
}
