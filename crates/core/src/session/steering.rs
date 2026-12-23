use super::*;

/// Spec 73: a message for the running turn, and where to say whether it went in.
pub(super) struct SteerRequest {
    messages: Vec<String>,
    attachments: Vec<MediaFile>,
    pub(super) reply: oneshot::Sender<bool>,
}

/// Spec 73: sends the user's messages into the running turn, from outside the session's lock.
#[derive(Clone)]
pub struct Steerer {
    pub(super) sender: Arc<Mutex<mpsc::UnboundedSender<SteerRequest>>>,
    pub(super) running: Arc<AtomicBool>,
    pub(super) steers: Arc<AtomicBool>,
}

impl Steerer {
    /// True when the running turn took the message. False when no turn runs, the agent cannot
    /// take it, or the turn ended first: the message then waits for the next turn.
    pub async fn steer(&self, text: String, attachments: Vec<MediaFile>) -> Result<bool, String> {
        self.steer_batch(vec![text], attachments).await
    }

    pub async fn steer_batch(
        &self,
        messages: Vec<String>,
        attachments: Vec<MediaFile>,
    ) -> Result<bool, String> {
        let (reply, answer) = oneshot::channel();
        {
            // Do not enqueue between the final drain and the next prompt.
            let sender = lock(&self.sender);
            if !self.running.load(Ordering::SeqCst) || !self.steers.load(Ordering::SeqCst) {
                return Ok(false);
            }
            if sender
                .send(SteerRequest {
                    messages,
                    attachments,
                    reply,
                })
                .is_err()
            {
                return Ok(false);
            }
        }
        answer
            .await
            .map_err(|_| "Delivery unconfirmed. Check the thread before sending again.".to_string())
    }
}

impl ThreadSession {
    pub(super) fn finish_steering(&mut self) {
        let _sender = lock(&self.steer_sender);
        self.running.store(false, Ordering::SeqCst);
        if let Some(steering) = self.steering.as_mut() {
            while let Ok(request) = steering.try_recv() {
                let _ = request.reply.send(false);
            }
        }
    }

    /// Spec 73: one of the user's messages into the running turn. It shows in the thread only
    /// once the agent took it.
    pub(super) async fn steer_in(
        &mut self,
        agent: &AgentConnection,
        session: &acp::SessionId,
        request: SteerRequest,
        events: &mut mpsc::UnboundedReceiver<AgentEvent>,
    ) -> Result<(), SessionError> {
        let saved = request
            .attachments
            .iter()
            .all(|file| crate::media::is_saved(&self.deps.home, file));
        if !saved {
            let _ = request.reply.send(false);
            return Ok(());
        }
        // The words so far belong before the user's message.
        self.flush()?;
        let text = request.messages.join("\n\n");
        let blocks = prompt_blocks(&text, &request.attachments, self.images);
        let steering = agent.steer(session, blocks);
        tokio::pin!(steering);
        let receipt = loop {
            tokio::select! {
                biased;
                result = &mut steering => break result,
                Some(event) = events.recv() => self.take(event)?,
            }
        };
        let injected = match receipt {
            Ok(harness_acp::Steered::Injected) => true,
            Ok(harness_acp::Steered::NoTurn) => false,
            // Dropping the receipt retains the batch for inspection. Never assume
            // that a lost response means the running agent did not take it.
            Ok(harness_acp::Steered::Unknown) | Err(_) => return Ok(()),
        };
        if injected {
            for message in &request.messages {
                self.apply_instruction(message).await?;
            }
            self.record(ThreadEvent::Steered {
                text,
                attachments: request.attachments,
            })?;
        }
        let _ = request.reply.send(injected);
        Ok(())
    }
}
