//! A project choice is inherited, not a second permission gate. Only threads
//! started by this chat and never independently adjusted may follow it upwards.
use super::*;

impl Threads {
    fn next_choice(&self, id: &str) -> Result<ThreadChoice, String> {
        if let Some(next) = self.controls(id).and_then(|open| open.choice.peek()) {
            return Ok(next);
        }
        let meta = self.deps().store().meta(id).map_err(|e| e.to_string())?;
        Ok(ThreadChoice {
            model: meta.model,
            thought_level: meta.thought_level,
            trust: meta.trust,
        })
    }

    pub(super) fn chat_limit(&self, project: &str, chat: &str) -> Result<Trust, String> {
        let deps = self.deps();
        let known = store::get(&deps.home, project)?;
        let meta = deps.store().meta(chat).map_err(|e| e.to_string())?;
        if known.archived
            || known.chat != chat
            || meta.archived
            || !meta.member.is_some_and(|m| m.chat && m.project == project)
        {
            return Err("The original project chat is unavailable.".into());
        }
        let next = self.next_choice(chat)?.trust;
        // A pending promotion cannot raise the authority of the running chat.
        Ok(match self.controls(chat).filter(|open| open.busy()) {
            Some(active) => next.min(active.hub.trust()),
            None => next.min(meta.trust),
        })
    }

    pub(super) async fn align_trust(&self, id: &str, trust: Trust) -> Result<(), String> {
        let mut choice = self.next_choice(id)?;
        if choice.trust == trust {
            return Ok(());
        }
        choice.trust = trust;
        if let Some(open) = self.controls(id) {
            open.apply_picker(choice).await
        } else {
            session::change_stored_choice(&self.deps(), id, choice).map_err(|e| e.to_string())
        }
    }

    /// The user changing an individual mode opts that thread out permanently.
    /// A model or reasoning change alone does not.
    pub(in crate::threads) fn record_trust_choice(
        &self,
        id: &str,
        trust: Trust,
    ) -> Result<(), String> {
        let deps = self.deps();
        let meta = deps.store().meta(id).map_err(|e| e.to_string())?;
        if let Some(member) = meta.member.filter(|m| !m.chat)
            && self.next_choice(id)?.trust != trust
        {
            store::change(&deps.home, &member.project, |p| {
                p.inherited_trust.remove(id);
                Ok(())
            })?;
        }
        Ok(())
    }

    /// Called under admission so a move or picker change cannot slip between
    /// checking the sender and admitting the message.
    pub(in crate::threads) async fn check_relay(&self, chat: &str, id: &str) -> Result<(), String> {
        let deps = self.deps();
        let meta = deps.store().meta(id).map_err(|e| e.to_string())?;
        let member = meta
            .member
            .filter(|m| !m.chat && !meta.archived)
            .ok_or("The destination is no longer a project thread.")?;
        let project = store::get(&deps.home, &member.project)?;
        let limit = self.chat_limit(&project.id, chat)?;
        let mut next = self.next_choice(id)?.trust;
        if project.inherited_trust.get(id) == Some(&next) && next != limit {
            self.align_trust(id, limit).await?;
            store::change(&deps.home, &project.id, |p| {
                p.inherited_trust.insert(id.into(), limit);
                Ok(())
            })?;
            next = limit;
        }
        // Never steer a more privileged active turn, even during a downgrade.
        if next > limit
            || self
                .controls(id)
                .is_some_and(|open| open.busy() && open.hub.trust() > limit)
        {
            return Err("This thread has more trust than the chat, so only the user can write to it. Tell them what it should do, or that they can give both the same trust.".into());
        }
        Ok(())
    }
}
