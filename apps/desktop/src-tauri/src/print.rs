//! Slides as a PDF without a dialog. The page lays the slides out for print, and WebView2 writes
//! what it would print to a file.

use std::path::Path;

/// One slide, in the inches that WebView2 counts in.
#[cfg(windows)]
const PAGE: (f64, f64) = (1280.0 / 96.0, 720.0 / 96.0);

#[cfg(windows)]
pub async fn pdf(window: &tauri::WebviewWindow, file: &Path) -> Result<(), String> {
    use std::sync::{Arc, Mutex, PoisonError};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_7, ICoreWebView2Environment6,
    };
    use webview2_com::PrintToPdfCompletedHandler;
    use windows_core::{HSTRING, Interface};

    let (send, answer) = tokio::sync::oneshot::channel::<Result<(), String>>();
    let send = Arc::new(Mutex::new(Some(send)));
    let tell = move |result| {
        if let Some(send) = send.lock().unwrap_or_else(PoisonError::into_inner).take() {
            let _ = send.send(result);
        }
    };
    let path = HSTRING::from(file);
    window
        .with_webview(move |view| {
            let finished = tell.clone();
            let handler = PrintToPdfCompletedHandler::create(Box::new(move |status, saved| {
                finished(match status {
                    Ok(()) if saved => Ok(()),
                    Ok(()) => Err("The PDF could not be written.".into()),
                    Err(error) => Err(error.to_string()),
                });
                Ok(())
            }));
            // SAFETY: Tauri runs this on the thread that owns the webview, and COM keeps the
            // handler and the settings for as long as it needs them.
            let started = unsafe {
                (|| {
                    let settings = view
                        .environment()
                        .cast::<ICoreWebView2Environment6>()?
                        .CreatePrintSettings()?;
                    settings.SetPageWidth(PAGE.0)?;
                    settings.SetPageHeight(PAGE.1)?;
                    settings.SetMarginTop(0.0)?;
                    settings.SetMarginRight(0.0)?;
                    settings.SetMarginBottom(0.0)?;
                    settings.SetMarginLeft(0.0)?;
                    settings.SetShouldPrintBackgrounds(true)?;
                    settings.SetShouldPrintHeaderAndFooter(false)?;
                    view.controller()
                        .CoreWebView2()?
                        .cast::<ICoreWebView2_7>()?
                        .PrintToPdf(&path, &settings, &handler)
                })()
            };
            if let Err(error) = started {
                tell(Err(error.to_string()));
            }
        })
        .map_err(|error| error.to_string())?;
    answer
        .await
        .map_err(|_| "The window closed before the PDF was ready.".to_string())?
}

#[cfg(not(windows))]
pub async fn pdf(_: &tauri::WebviewWindow, _: &Path) -> Result<(), String> {
    Err("Squad can save slides as PDF only on Windows.".into())
}
