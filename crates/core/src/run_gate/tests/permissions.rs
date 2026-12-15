use super::*;

struct Refuse(Mutex<Vec<String>>);

impl Asker for Refuse {
    fn ask(&self, question: String, _options: Vec<String>) -> AskFuture {
        self.0.lock().unwrap().push(question);
        Box::pin(async { "Refuse".into() })
    }
}

#[tokio::test]
async fn command_prompt_and_record_share_a_subject_without_authorizing_the_tool() {
    let dir = tempfile::tempdir().unwrap();
    let events = Arc::new(Mutex::new(Vec::new()));
    let record = events.clone();
    let asker = Arc::new(Refuse(Mutex::default()));
    let hub = RunHub::new(
        gate(dir.path()),
        Arc::new(move |event| record.lock().unwrap().push(event)),
        asker.clone(),
    );
    for (command, title, expected) in [
        ("", Some("harness: read_playbook"), "harness: read_playbook"),
        ("echo hello", Some("different label"), "echo hello"),
        (" ", None, "an unnamed tool (provider supplied no command)"),
    ] {
        let request = serde_json::from_value(json!({
            "sessionId":"a", "toolCall":{"toolCallId":"exec","kind":"execute","rawInput":{"command":command}},
            "options":[{"optionId":"allow","name":"Allow","kind":"allow_once"},{"optionId":"deny","name":"Refuse","kind":"reject_once"}]
        })).unwrap();
        let decision = hub
            .check_with_title("fake", GateRequest::Permission(request), title)
            .await;
        assert!(matches!(decision, GateDecision::Refuse { .. }));
        assert_eq!(
            asker.0.lock().unwrap().pop().unwrap(),
            format!("The agent wants to run `{expected}`. Allow it?")
        );
        let events = std::mem::take(&mut *events.lock().unwrap());
        assert_eq!(events.len(), 2);
        for event in events {
            assert!(matches!(event, ThreadEvent::Gate {subject,..} if subject == expected));
        }
    }
}
