use crate::threads::Threads;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};

const ID: &str = "harness-active";
const OPEN: &str = "open";
const QUIT: &str = "quit";

#[derive(Default)]
struct TrayState {
    scheduled: AtomicBool,
    visible: AtomicBool,
}

fn active(app: &AppHandle) -> bool {
    app.try_state::<Arc<Threads>>()
        .is_some_and(|threads| threads.has_work())
}

fn show_icon(active: bool, visible_window: bool) -> bool {
    active || !visible_window
}

fn refresh(app: &AppHandle) {
    let Some(state) = app.try_state::<TrayState>() else {
        return;
    };
    state.scheduled.store(false, Ordering::Release);
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let visible = show_icon(active(app), window.is_visible().unwrap_or(false));
    if state.visible.load(Ordering::Acquire) != visible
        && let Some(icon) = app.tray_by_id(ID)
        && icon.set_visible(visible).is_ok()
    {
        state.visible.store(visible, Ordering::Release);
    }
}

pub fn schedule(app: &AppHandle) {
    let Some(state) = app.try_state::<TrayState>() else {
        return;
    };
    if state.scheduled.swap(true, Ordering::AcqRel) {
        return;
    }
    let handle = app.clone();
    if app.run_on_main_thread(move || refresh(&handle)).is_err() {
        state.scheduled.store(false, Ordering::Release);
    }
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        refresh(app);
    }
}

/// With a schedule or a watched pull request, closing the window never ends Harness, so the
/// tray has to. Running work needs a yes.
fn quit(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let sure = !active(&app)
            || rfd::MessageDialog::new()
                .set_title("Quit Harness?")
                .set_description("Threads are still working. Quitting interrupts them.")
                .set_buttons(rfd::MessageButtons::YesNo)
                .show()
                == rfd::MessageDialogResult::Yes;
        if sure {
            app.exit(0);
        }
    });
}

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let Some(image) = app.default_window_icon() else {
        return Ok(());
    };
    let Some(window) = app.get_webview_window("main") else {
        return Ok(());
    };
    let menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, OPEN, "Open Harness", true, None::<&str>)?,
            &MenuItem::with_id(app, QUIT, "Quit Harness", true, None::<&str>)?,
        ],
    )?;
    let tray = TrayIconBuilder::with_id(ID)
        .icon(image.clone())
        .tooltip("Open Harness")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            OPEN => show(app),
            QUIT => quit(app),
            _ => {}
        })
        .on_tray_icon_event(|icon, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show(icon.app_handle());
            }
        })
        .build(app)?;
    tray.set_visible(false)?;
    app.manage(TrayState::default());
    let app = app.clone();
    let main = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. }
            if active(&app) || crate::automations::keeps_open(&app) =>
        {
            api.prevent_close();
            // Hide only after establishing a way back to the same webview.
            if tray.set_visible(true).is_ok() {
                app.state::<TrayState>()
                    .visible
                    .store(true, Ordering::Release);
                let _ = main.hide();
                // Nobody expects a window they closed to listen. The page hears of it and
                // closes the microphone.
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    app.state::<harness_core::speech::Speech>().stop().await;
                });
            }
        }
        WindowEvent::Focused(true) => refresh(&app),
        _ => {}
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hidden_window_keeps_a_way_back_even_after_work_finishes() {
        assert!(show_icon(true, true));
        assert!(show_icon(true, false));
        assert!(show_icon(false, false));
        assert!(!show_icon(false, true));
    }
}
