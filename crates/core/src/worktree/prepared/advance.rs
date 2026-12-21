//! A second agent may commit while a private draft is waiting. Let Git update
//! only changed files. Never reset, force a checkout or switch an adopted copy.
use super::*;

impl PreparedCheckout {
    pub(crate) fn for_send(
        &mut self,
        settings: &harness_contracts::Settings,
        provider: &str,
        available: impl FnOnce() -> bool,
    ) -> Option<CheckedCheckout> {
        let (top, next) = self.verified_pair()?;
        if self.commit == next {
            return Some(self.checked(&top));
        }
        if !settings.threads.prepare_checkout || !available() {
            return None;
        }
        let effective = crate::settings::for_project(settings, &self.source).ok()?;
        crate::settings::check_provider(&effective, provider).ok()?;
        crate::run_gate::compile(&effective.gate).ok()?;
        self.advance(&next)?;
        // A writer might already have advanced the source again. Only try
        // once, then let normal admission choose a new worktree if needed.
        self.check()
    }

    fn advance(&mut self, next: &str) -> Option<()> {
        // A hook can distinguish initial creation from a later switch. New
        // attributes can affect files whose blob IDs stayed the same.
        let hook = self.git.query(
            &self.path,
            &[
                "rev-parse",
                "--path-format=absolute",
                "--git-path",
                "hooks/post-checkout",
            ],
        )?;
        let path = Path::new(
            std::str::from_utf8(&hook)
                .ok()?
                .trim_end_matches(['\r', '\n']),
        );
        if !path.is_absolute() || path.try_exists().ok()? {
            return None;
        }
        // Preserve the last reference to the old commit after a rewrite.
        self.git.query(
            &self.path,
            &["merge-base", "--is-ancestor", &self.commit, next],
        )?;
        self.git.query(
            &self.path,
            &[
                "diff",
                "--quiet",
                "--no-ext-diff",
                &self.commit,
                next,
                "--",
                ".gitattributes",
                ":(glob)**/.gitattributes",
            ],
        )?;
        self.git.query(
            &self.path,
            &[
                "checkout",
                "--detach",
                "--quiet",
                "--no-overwrite-ignore",
                "--no-recurse-submodules",
                next,
            ],
        )?;
        self.commit = next.into();
        Some(())
    }
}
