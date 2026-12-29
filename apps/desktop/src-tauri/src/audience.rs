//! The slides on a second screen, while the main window shows the speaker's view. This window gets
//! the slides through its own channel and answers with keys and clicks. It hears nothing else.
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use harness_contracts::{AudienceSays, AudienceShow};
use tauri::ipc::Channel;
use tauri::{Emitter, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "audience";
const EVENT: &str = "audience";
/// How soon a screen that was pulled out is noticed.
const LOOK: Duration = Duration::from_secs(1);

#[derive(Default)]
struct Show {
    /// Tells a new presentation from the one before it.
    run: u64,
    channel: Option<Channel<AudienceShow>>,
    turns: usize,
    /// Where the main window stood, and whether it had to give up its screen.
    before: Option<Before>,
}

#[derive(Clone, Copy)]
struct Before {
    position: tauri::PhysicalPosition<i32>,
    maximized: bool,
    moved: bool,
}

#[derive(Default)]
pub struct Audience(Mutex<Show>);

impl Audience {
    fn show(&self) -> MutexGuard<'_, Show> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Which screens the audience and the speaker get. The audience starts on one that is not the
/// main screen, and each turn takes it to the next one.
fn seats(count: usize, primary: usize, turns: usize) -> Option<(usize, usize)> {
    if count < 2 {
        return None;
    }
    let primary = primary.min(count - 1);
    let mut order: Vec<usize> = (0..count).filter(|&index| index != primary).collect();
    let other = order[0];
    order.push(primary);
    let audience = order[turns % count];
    let speaker = if audience == primary { other } else { primary };
    Some((audience, speaker))
}

/// What a command from the audience's window may be.
pub fn allowed(command: &str) -> bool {
    matches!(command, "audience_follow" | "audience_say")
}

fn only(label: &str, window: &WebviewWindow) -> Result<(), String> {
    if window.label() == label {
        Ok(())
    } else {
        Err("Unavailable in this window.".into())
    }
}

fn text(error: tauri::Error) -> String {
    error.to_string()
}

fn primary(window: &WebviewWindow, screens: &[tauri::Monitor]) -> Result<usize, String> {
    let main = window.primary_monitor().map_err(text)?;
    Ok(main
        .and_then(|main| {
            screens
                .iter()
                .position(|screen| screen.position() == main.position())
        })
        .unwrap_or(0))
}

fn fill(window: &WebviewWindow, screen: &tauri::Monitor) -> Result<(), String> {
    window.set_fullscreen(false).map_err(text)?;
    if window.is_maximized().unwrap_or(false) {
        window.unmaximize().map_err(text)?;
    }
    window.set_position(*screen.position()).map_err(text)?;
    window.set_fullscreen(true).map_err(text)
}

/// Puts each window on its screen. False when there is only one.
fn seat(main: &WebviewWindow, audience: &WebviewWindow, turns: usize) -> Result<bool, String> {
    let screens = main.available_monitors().map_err(text)?;
    let Some((theirs, mine)) = seats(screens.len(), primary(main, &screens)?, turns) else {
        return Ok(false);
    };
    fill(audience, &screens[theirs])?;
    let here = main.current_monitor().map_err(text)?;
    if here.is_some_and(|here| here.position() == screens[mine].position()) {
        main.set_fullscreen(true).map_err(text)?;
    } else {
        if let Some(before) = &mut main.state::<Audience>().show().before {
            before.moved = true;
        }
        fill(main, &screens[mine])?;
    }
    Ok(true)
}

/// Opens the slides on the other screen. False when this computer has only one.
#[tauri::command]
pub async fn open_audience(window: WebviewWindow) -> Result<bool, String> {
    only("main", &window)?;
    if window.available_monitors().map_err(text)?.len() < 2 {
        return Ok(false);
    }
    let app = window.app_handle();
    // The window's own thread answers this, and it may be waiting for the lock below.
    let before = Before {
        position: window.outer_position().map_err(text)?,
        maximized: window.is_maximized().unwrap_or(false),
        moved: false,
    };
    let run = {
        let state = window.state::<Audience>();
        let mut show = state.show();
        if app.get_webview_window(LABEL).is_some() {
            return Err("The slides are already on another screen.".into());
        }
        *show = Show {
            run: show.run + 1,
            before: Some(before),
            ..Show::default()
        };
        show.run
    };
    // Always the trusted app shell. What the audience sees comes through its channel.
    let audience = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::default())
        .title("Slides — Squad")
        .background_color(tauri::window::Color(0, 0, 0, 255))
        .decorations(false)
        .focused(false)
        .visible(false)
        .disable_drag_drop_handler()
        .build()
        .map_err(text)?;
    let seated = seat(&window, &audience, 0).and_then(|seated| {
        if seated {
            audience.show().map_err(text)?;
            window.set_focus().map_err(text)?;
        }
        Ok(seated)
    });
    if !matches!(seated, Ok(true)) {
        let _ = audience.destroy();
        restore(&window);
        return seated;
    }
    watch(window.clone(), run);
    Ok(true)
}

/// A screen that is pulled out takes its window along to another one, on top of the speaker's.
fn watch(main: WebviewWindow, run: u64) {
    let count = |window: &WebviewWindow| window.available_monitors().map(|screens| screens.len());
    let Ok(then) = count(&main) else { return };
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(LOOK).await;
            let Some(audience) = main.get_webview_window(LABEL) else {
                return;
            };
            if main.state::<Audience>().show().run != run {
                return;
            }
            if count(&main).is_ok_and(|now| now < then) {
                let _ = audience.destroy();
                return;
            }
        }
    });
}

/// Lets the audience and the speaker change screens.
#[tauri::command]
pub async fn turn_audience(window: WebviewWindow) -> Result<(), String> {
    only("main", &window)?;
    let Some(audience) = window.get_webview_window(LABEL) else {
        return Ok(());
    };
    let turns = {
        let state = window.state::<Audience>();
        let mut show = state.show();
        show.turns += 1;
        show.turns
    };
    seat(&window, &audience, turns)?;
    window.set_focus().map_err(text)
}

#[tauri::command]
pub async fn close_audience(window: WebviewWindow) -> Result<(), String> {
    only("main", &window)?;
    if let Some(audience) = window.get_webview_window(LABEL) {
        audience.destroy().map_err(text)?;
    }
    restore(&window);
    Ok(())
}

fn restore(main: &WebviewWindow) {
    let Some(before) = main.state::<Audience>().show().before.take() else {
        return;
    };
    let _ = main.set_fullscreen(false);
    if !before.moved {
        return;
    }
    if before.maximized {
        // It would maximize on the screen it is on now.
        let _ = main.unmaximize();
    }
    let _ = main.set_position(before.position);
    if before.maximized {
        let _ = main.maximize();
    }
}

/// Sends the audience's window what to show.
#[tauri::command]
pub async fn tell_audience(window: WebviewWindow, show: AudienceShow) -> Result<(), String> {
    only("main", &window)?;
    let channel = window.state::<Audience>().show().channel.clone();
    match channel {
        Some(channel) => channel.send(show).map_err(text),
        // It asks for everything once it is ready.
        None => Ok(()),
    }
}

#[tauri::command]
pub async fn audience_follow(
    window: WebviewWindow,
    channel: Channel<AudienceShow>,
) -> Result<(), String> {
    only(LABEL, &window)?;
    window.state::<Audience>().show().channel = Some(channel);
    window
        .emit_to("main", EVENT, AudienceSays::Ready)
        .map_err(text)
}

#[tauri::command]
pub async fn audience_say(window: WebviewWindow, says: AudienceSays) -> Result<(), String> {
    only(LABEL, &window)?;
    match says {
        // The main window hears of it when the window is gone, however that came about.
        AudienceSays::Closed => window.destroy().map_err(text),
        says => window.emit_to("main", EVENT, says).map_err(text),
    }
}

/// Neither window stays without the other.
pub fn cleanup<R: Runtime>(window: &tauri::Window<R>, event: &tauri::WindowEvent) {
    match (window.label(), event) {
        (LABEL, tauri::WindowEvent::Destroyed) => {
            window.state::<Audience>().show().channel = None;
            let _ = window.emit_to("main", EVENT, AudienceSays::Closed);
        }
        ("main", tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed) => {
            if let Some(audience) = window.get_webview_window(LABEL) {
                let _ = audience.destroy();
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_audience_gets_a_screen_that_is_not_the_main_one() {
        assert_eq!(seats(1, 0, 0), None);
        assert_eq!(seats(0, 0, 0), None);
        assert_eq!(seats(2, 0, 0), Some((1, 0)));
        assert_eq!(seats(2, 1, 0), Some((0, 1)));
        // Without a main screen any will do.
        assert_eq!(seats(2, 9, 0), Some((0, 1)));
    }

    #[test]
    fn a_turn_changes_the_screens_and_comes_back() {
        assert_eq!(seats(2, 0, 1), Some((0, 1)));
        assert_eq!(seats(2, 0, 2), seats(2, 0, 0));
        let all: Vec<_> = (0..3).filter_map(|turns| seats(3, 1, turns)).collect();
        assert_eq!(all, [(0, 1), (2, 1), (1, 0)]);
    }

    #[test]
    fn the_audience_can_only_follow_and_answer() {
        assert!(allowed("audience_follow") && allowed("audience_say"));
        for command in [
            "open_audience",
            "turn_audience",
            "tell_audience",
            "close_audience",
            "viewer_content",
            "open_viewer",
            "thread_picture",
            "read_thread_file",
            "save_thread_file",
            "send_message",
            "report_ui_error",
        ] {
            assert!(!allowed(command), "{command}");
        }
    }

    #[test]
    fn the_audience_window_has_no_permission_to_listen_or_touch_windows() {
        let read = |text: &str| serde_json::from_str::<serde_json::Value>(text).unwrap();
        let own = read(include_str!("../capabilities/audience.json"));
        assert_eq!(own["windows"], serde_json::json!([LABEL]));
        assert_eq!(
            own["permissions"],
            serde_json::json!(["notification:allow-is-permission-granted"])
        );
        for other in [
            include_str!("../capabilities/default.json"),
            include_str!("../capabilities/viewers.json"),
        ] {
            let other = read(other);
            for pattern in other["windows"].as_array().unwrap() {
                let start = pattern.as_str().unwrap().trim_end_matches('*');
                assert!(!LABEL.starts_with(start));
            }
        }
    }
}
