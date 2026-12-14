use std::sync::mpsc::{self, RecvTimeoutError};
use std::time::Duration;
use windows::System::Power::{PowerManager, PowerSupplyStatus};

fn adequate(status: Option<PowerSupplyStatus>) -> bool {
    status == Some(PowerSupplyStatus::Adequate)
}

// Windows execution state belongs to the calling OS thread, not a Tokio task.
pub(super) fn during_work(interval: Duration) -> Option<mpsc::Sender<()>> {
    let (release, rx) = mpsc::channel();
    std::thread::Builder::new()
        .name("Harness night power".into())
        .spawn(move || {
            let mut guard = None;
            loop {
                let powered = adequate(PowerManager::PowerSupplyStatus().ok());
                if !powered {
                    guard = None;
                } else if guard.is_none() {
                    guard = keepawake::Builder::default()
                        .idle(true)
                        .display(false)
                        .reason("Harness overnight assignment")
                        .create()
                        .ok();
                }
                if !matches!(rx.recv_timeout(interval), Err(RecvTimeoutError::Timeout)) {
                    break;
                }
            }
            drop(guard);
        })
        .ok()?;
    Some(release)
}

#[test]
fn unknown_or_insufficient_power_does_not_inhibit_idle_sleep() {
    assert!(!adequate(None));
    assert!(!adequate(Some(PowerSupplyStatus::NotPresent)));
    assert!(adequate(Some(PowerSupplyStatus::Adequate)));
}
