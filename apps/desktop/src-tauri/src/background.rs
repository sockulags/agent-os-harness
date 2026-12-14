use crate::threads::Threads;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};

const ID: &str = "harness-active";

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

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let Some(image) = app.default_window_icon() else {
        return Ok(());
    };
    let Some(window) = app.get_webview_window("main") else {
        return Ok(());
    };
    let tray = TrayIconBuilder::with_id(ID)
        .icon(image.clone())
        .tooltip("Open Harness")
        .on_tray_icon_event(|icon, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
                && let Some(window) = icon.app_handle().get_webview_window("main")
            {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
                refresh(icon.app_handle());
            }
        })
        .build(app)?;
    tray.set_visible(false)?;
    app.manage(TrayState::default());
    let app = app.clone();
    let main = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } if active(&app) => {
            api.prevent_close();
            // Hide only after establishing a way back to the same webview.
            if tray.set_visible(true).is_ok() {
                app.state::<TrayState>()
                    .visible
                    .store(true, Ordering::Release);
                let _ = main.hide();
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
