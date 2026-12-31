//! On-device chat dictation. A single worker owns the loaded model and its CPU
//! pool. Only the provisional and finalized words cross back into the window.
mod assets;
mod kb_whisper;
mod phrases;
use harness_contracts::{DictationLanguage, SpeechEvent};
use kb_whisper::KbWhisper;
use phrases::Phrases;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};
use tinyasr::{Event, Models, Options, Session, Word};

/// The window may still be asking for permission to use the microphone.
const FIRST_SOUND: Duration = Duration::from_secs(120);
const NEXT_SOUND: Duration = Duration::from_secs(15);

/// Gets a file of at most so many bytes.
type Fetch = dyn Fn(&str, u64) -> Result<Vec<u8>, String> + Send;
type Report = Arc<dyn Fn(SpeechEvent) + Send + Sync>;

pub fn threads() -> usize {
    std::thread::available_parallelism().map_or(1, |n| n.get().min(4))
}

struct Recording {
    id: String,
    audio: mpsc::SyncSender<Vec<u8>>,
    // The owner can cancel during a download, before recording has begun.
    loading: Option<Report>,
}
type Active = Arc<Mutex<Option<Recording>>>;

struct Request {
    id: String,
    language: DictationLanguage,
    kb_whisper: bool,
    terms: Vec<String>,
    audio: mpsc::Receiver<Vec<u8>>,
    report: Report,
}

pub struct Dictation {
    active: Active,
    requests: mpsc::SyncSender<Request>,
}

impl Dictation {
    pub fn new(
        root: PathBuf,
        fetch: impl Fn(&str, u64) -> Result<Vec<u8>, String> + Send + 'static,
    ) -> Result<Self, String> {
        let active = Active::default();
        let current = active.clone();
        let (requests, receiver) = mpsc::sync_channel(1);
        std::thread::Builder::new()
            .name("chat-dictation".into())
            .spawn(move || {
                let mut warm = None;
                while let Ok(request) = next(&receiver, &mut warm) {
                    if !owns(&current, &request.id) {
                        continue;
                    }
                    let result = transcribe(&request, &current, &mut warm, &root, &fetch);
                    let mut slot = current.lock().unwrap();
                    if slot.as_ref().is_some_and(|s| s.id == request.id) {
                        *slot = None;
                    } else if result.is_err() {
                        // Only startup can return Err. Stop during loading
                        // already sent its terminal event.
                        continue;
                    }
                    drop(slot);
                    match result {
                        Ok(None) => {}
                        Ok(Some(event)) => (request.report)(event),
                        Err(message) => (request.report)(SpeechEvent::Failed { message }),
                    }
                }
            })
            .map_err(|error| error.to_string())?;
        Ok(Self { active, requests })
    }

    pub fn start(
        &self,
        id: String,
        language: DictationLanguage,
        kb_whisper: bool,
        terms: Vec<String>,
        report: Report,
    ) -> Result<(), String> {
        let mut slot = self.active.lock().unwrap();
        if slot.is_some() {
            return Err("Another message is already using dictation.".into());
        }
        if terms.len() > 32 || terms.iter().any(|term| term.len() > 320) {
            return Err("Too many project words or a name is too long.".into());
        }
        let (sender, audio) = mpsc::sync_channel(250);
        self.requests
            .try_send(Request {
                id: id.clone(),
                language,
                kb_whisper: kb_whisper && language == DictationLanguage::Sv,
                terms,
                audio,
                report: report.clone(),
            })
            .map_err(|_| "Dictation is unavailable. Try again in a moment.")?;
        *slot = Some(Recording {
            id,
            audio: sender,
            loading: Some(report),
        });
        Ok(())
    }

    pub fn audio(&self, id: &str, pcm: &[u8]) -> Result<(), String> {
        if pcm.is_empty() || pcm.len() > 1280 || !pcm.len().is_multiple_of(2) {
            return Err("Dictation needs a 40 ms packet of mono sound.".into());
        }
        let slot = self.active.lock().unwrap();
        let Some(s) = slot.as_ref().filter(|s| s.id == id && s.loading.is_none()) else {
            return Err("This dictation session is no longer listening.".into());
        };
        s.audio
            .try_send(pcm.to_vec())
            .map_err(|_| "Dictation fell behind. Try a shorter message.".into())
    }

    pub fn stop(&self, id: &str) {
        let mut slot = self.active.lock().unwrap();
        if slot.as_ref().is_some_and(|s| s.id == id) {
            // Dropping the sender closes the queue *after* its last packet.
            let session = slot.take().unwrap();
            drop(slot);
            if let Some(tell) = session.loading {
                tell(SpeechEvent::Stopped);
            }
        }
    }
}

fn owns(active: &Active, id: &str) -> bool {
    active.lock().unwrap().as_ref().is_some_and(|s| s.id == id)
}

struct Loaded {
    language: DictationLanguage,
    tiny: Models,
    kb: Option<KbWhisper>,
}
type Warm = Option<Loaded>;

fn next(rx: &mpsc::Receiver<Request>, warm: &mut Warm) -> Result<Request, mpsc::RecvError> {
    if warm.is_some() {
        if let Ok(request) = rx.recv_timeout(Duration::from_secs(60)) {
            return Ok(request);
        }
        *warm = None;
    }
    rx.recv()
}

fn transcribe(
    request: &Request,
    active: &Active,
    warm: &mut Warm,
    root: &Path,
    fetch: &Fetch,
) -> Result<Option<SpeechEvent>, String> {
    if warm
        .as_ref()
        .is_none_or(|loaded| loaded.language != request.language)
    {
        *warm = None;
        *warm = Some(Loaded {
            language: request.language,
            tiny: assets::load(root, request.language, fetch)?,
            kb: None,
        });
    }
    let loaded = warm.as_mut().unwrap();
    if !request.kb_whisper {
        loaded.kb = None;
    } else if loaded.kb.is_none() {
        loaded.kb = Some(KbWhisper::load(&assets::kb_whisper(root, fetch)?)?);
    }
    let lang = match request.language {
        DictationLanguage::Sv => "sv",
        DictationLanguage::En => "en",
    };
    // With KB-Whisper, TinyASR only shows the words until the phrase is over.
    let mut phrases = loaded.kb.as_mut().map(|kb| {
        let prompt = request.terms.join(", ");
        Phrases::new(move |sound: &[f32]| kb.read(sound, &prompt))
    });
    let terms = match phrases {
        Some(_) => vec![],
        None => request.terms.iter().map(String::as_str).collect::<Vec<_>>(),
    };
    // As in the original demo, pace live passes by their measured CPU time.
    // TinyASR uses the context graph only for beam search.
    let origin = Instant::now();
    let options = Options {
        clock: Some(Box::new(move || origin.elapsed().as_secs_f64())),
        beam: if terms.is_empty() { 1 } else { 4 },
        // Keep interim revisions greedy. Search more alternatives only at
        // a sentence boundary or on Stop when there is a project dictionary.
        low_cpu: !terms.is_empty() || phrases.is_some(),
        ..Default::default()
    };
    let mut session = Session::new(&loaded.tiny, lang, options)?;
    session.set_context_phrases(&terms, 1.3);
    {
        let mut slot = active.lock().unwrap();
        let Some(owner) = slot.as_mut().filter(|s| s.id == request.id) else {
            return Ok(None);
        };
        owner.loading = None;
    }
    (request.report)(SpeechEvent::Ready);
    let mut samples = [0.0f32; 640];
    let mut patience = FIRST_SOUND;
    loop {
        match request.audio.recv_timeout(patience) {
            Ok(pcm) => {
                patience = NEXT_SOUND;
                for (out, bytes) in samples.iter_mut().zip(pcm.chunks_exact(2)) {
                    *out = f32::from(i16::from_le_bytes([bytes[0], bytes[1]])) / 32768.0;
                }
                let sound = &samples[..pcm.len() / 2];
                let events = session.push(sound);
                match &mut phrases {
                    Some(phrases) => phrases.push(sound, events, &request.report),
                    None => forward(events, &request.report),
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                return Ok(Some(SpeechEvent::Failed {
                    message: "The microphone stopped sending sound.".into(),
                }));
            }
        }
    }
    let events = session.finish();
    match &mut phrases {
        Some(phrases) => phrases.finish(events, &request.report),
        None => forward(events, &request.report),
    }
    Ok(Some(SpeechEvent::Stopped))
}

fn line<'a>(words: impl IntoIterator<Item = &'a Word>) -> String {
    let mut text = String::new();
    for word in words {
        if !text.is_empty() && !word.join {
            text.push(' ');
        }
        text.push_str(&word.text);
    }
    text
}

fn forward(events: Vec<Event>, report: &Report) {
    for event in events {
        match event {
            Event::Partial { open, tail } => report(SpeechEvent::Partial {
                text: line(open.iter().chain(&tail)),
            }),
            Event::Commit(words) => report(SpeechEvent::Sentence { text: line(&words) }),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use DictationLanguage::{En, Sv};

    fn listener() -> (Report, mpsc::Receiver<SpeechEvent>) {
        let (tx, rx) = mpsc::channel();
        (Arc::new(move |event| tx.send(event).unwrap()), rx)
    }

    #[test]
    fn cancelled_download_cannot_poison_the_next_recording() {
        let root = tempfile::tempdir().unwrap();
        let (loading, entered) = mpsc::channel();
        let (release, wait) = mpsc::channel();
        let worker = Dictation::new(root.path().to_owned(), move |_, _| {
            loading.send(()).unwrap();
            wait.recv().unwrap();
            Err("Offline".into())
        })
        .unwrap();
        let (first, events) = listener();
        worker
            .start("first".into(), Sv, false, vec![], first.clone())
            .unwrap();
        entered.recv().unwrap();
        assert!(worker.audio("first", &[1, 0]).is_err());
        assert!(
            worker
                .start("second".into(), En, false, vec![], first)
                .is_err()
        );
        worker.stop("other");
        assert!(events.try_recv().is_err());
        worker.stop("first");
        assert_eq!(events.recv().unwrap(), SpeechEvent::Stopped);
        let (second, next) = listener();
        worker
            .start("second".into(), En, false, vec![], second)
            .unwrap();
        worker.stop("first");
        release.send(()).unwrap();
        entered.recv().unwrap();
        release.send(()).unwrap();
        assert_eq!(
            next.recv().unwrap(),
            SpeechEvent::Failed {
                message: "Offline".into()
            }
        );
        assert!(events.recv().is_err());
    }

    #[test]
    fn stop_drains_queued_audio_and_rejects_late_packets() {
        let (tx, rx) = mpsc::sync_channel(2);
        let (requests, _requests) = mpsc::sync_channel(1);
        let worker = Dictation {
            active: Arc::new(Mutex::new(Some(Recording {
                id: "mine".into(),
                audio: tx,
                loading: None,
            }))),
            requests,
        };
        assert!(worker.audio("mine", &[1]).is_err());
        assert!(worker.audio("other", &[1, 0]).is_err());
        worker.audio("mine", &[2, 0]).unwrap();
        worker.audio("mine", &[3, 0]).unwrap();
        worker.stop("mine");
        assert!(worker.audio("mine", &[4, 0]).is_err());
        assert_eq!(
            rx.into_iter().collect::<Vec<_>>(),
            vec![vec![2, 0], vec![3, 0]]
        );
    }

    #[test]
    fn forwards_revisions_then_commits_joined_punctuation_once() {
        let (report, events) = listener();
        let word = |s: &str, join| Word {
            text: s.into(),
            start: 0.,
            end: 1.,
            join,
        };
        forward(
            vec![
                Event::Partial {
                    open: vec![word("Hej", false)],
                    tail: vec![word("du", false)],
                },
                Event::Commit(vec![word("Hej", false), word("då", false), word("!", true)]),
            ],
            &report,
        );
        assert_eq!(
            events.recv().unwrap(),
            SpeechEvent::Partial {
                text: "Hej du".into()
            }
        );
        assert_eq!(
            events.recv().unwrap(),
            SpeechEvent::Sentence {
                text: "Hej då!".into()
            }
        );
        assert!(events.try_recv().is_err());
    }
}
