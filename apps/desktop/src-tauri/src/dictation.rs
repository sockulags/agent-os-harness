//! Chat dictation. Hands-free continues to own the Referat speech process.
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use harness_contracts::{DictationLanguage, SpeechEvent, SwedishEngine};
use harness_dictation::Dictation;
use tauri::{Manager, State, ipc::Channel};

#[derive(Default)]
pub struct Microphone(OnceLock<Result<Dictation, String>>);

impl Microphone {
    fn engine(&self) -> Result<&Dictation, String> {
        self.0
            .get()
            .ok_or("Dictation has not started.")?
            .as_ref()
            .map_err(Clone::clone)
    }
}

/// For the speech files, which come from fixed addresses.
pub fn client() -> reqwest::Result<reqwest::Client> {
    #[expect(deprecated)]
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    reqwest::Client::builder()
        // GitHub sends a release file from another address.
        .https_only(true)
        .redirect(reqwest::redirect::Policy::limited(3))
        // A large model may take long, as long as something arrives.
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(30))
        .build()
}

// Only the model loader can request a download. It supplies one of four
// pinned URLs, verifies SHA-256 and caches the result outside the project.
fn fetch(url: &str, limit: u64) -> Result<Vec<u8>, String> {
    tauri::async_runtime::block_on(async {
        let mut response = client()?.get(url).send().await?.error_for_status()?;
        let mut bytes = vec![];
        while let Some(chunk) = response.chunk().await? {
            if (bytes.len() + chunk.len()) as u64 > limit {
                break;
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok::<_, reqwest::Error>(bytes)
    })
    .map_err(|_| {
        "Could not download the speech model. Check your internet connection and try again.".into()
    })
}

#[tauri::command]
pub fn dictation_start(
    app: tauri::AppHandle,
    mic: State<'_, Microphone>,
    id: String,
    language: DictationLanguage,
    engine: SwedishEngine,
    words: Vec<String>,
    on_event: Channel<SpeechEvent>,
) -> Result<(), String> {
    mic.0.get_or_init(|| {
        let root = app
            .path()
            .app_cache_dir()
            .map_err(|error| error.to_string())?;
        Dictation::new(root.join("tinyasr"), fetch)
    });
    mic.engine()?.start(
        id,
        language,
        engine == SwedishEngine::KbWhisperSmall,
        words,
        Arc::new(move |event| {
            let _ = on_event.send(event);
        }),
    )
}

#[tauri::command]
pub fn dictation_audio(
    mic: State<'_, Microphone>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(pcm) = request.body() else {
        return Err("The sound came without its samples.".into());
    };
    let id = request
        .headers()
        .get("recording")
        .and_then(|v| v.to_str().ok())
        .ok_or("Missing recording.")?;
    mic.engine()?.audio(id, pcm)
}

#[tauri::command]
pub fn dictation_stop(mic: State<'_, Microphone>, id: String) -> Result<(), String> {
    mic.engine()?.stop(&id);
    Ok(())
}
