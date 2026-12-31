//! Replay 16 kHz mono signed little-endian 16-bit PCM through the desktop worker.
//! cargo run --release -p harness-dictation --example replay -- MODELS sv FILE.pcm ...
//! MODELS contains the verified .gz files. DICTATION_WORDS is a comma-separated
//! KB_WHISPER=1 lets KB-Whisper small write Swedish.
//! list, e.g. "Squad,my-store". No transcript substitutions are made here.
use harness_contracts::{DictationLanguage, SpeechEvent};
use harness_dictation::Dictation;
use serde_json::json;
use std::path::Path;
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

fn main() {
    let mut args = std::env::args().skip(1);
    let root = args.next().expect("directory containing the model files");
    let language = match args.next().as_deref() {
        Some("sv") => DictationLanguage::Sv,
        Some("en") => DictationLanguage::En,
        _ => panic!("choose sv or en"),
    };
    let terms = std::env::var("DICTATION_WORDS")
        .unwrap_or_default()
        .split(',')
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect::<Vec<_>>();
    let kb = std::env::var_os("KB_WHISPER").is_some();
    let engine = Dictation::new(root.into(), |url, _| Err(format!("Missing {url}"))).unwrap();
    for (i, path) in args.enumerate() {
        let bytes = std::fs::read(&path).unwrap();
        let clip = Path::new(&path).file_stem().unwrap().to_string_lossy();
        let (tx, rx) = mpsc::channel();
        let report = Arc::new(move |event| tx.send((Instant::now(), event)).unwrap());
        let id = i.to_string();
        let loading = Instant::now();
        engine
            .start(id.clone(), language, kb, terms.clone(), report)
            .unwrap();
        let (start, ready) = rx.recv().unwrap();
        assert_eq!(ready, SpeechEvent::Ready);
        let mut max_lag = Duration::ZERO;
        let mut elapsed = Duration::ZERO;
        for chunk in bytes.chunks(1280) {
            elapsed += Duration::from_secs_f64(chunk.len() as f64 / 32000.);
            std::thread::sleep(elapsed.saturating_sub(start.elapsed()));
            max_lag = max_lag.max(start.elapsed().saturating_sub(elapsed));
            engine.audio(&id, chunk).unwrap();
        }
        let stop = Instant::now();
        engine.stop(&id);
        let mut words = Vec::new();
        let mut first = None;
        let mut updates = 0;
        for (now, event) in rx {
            match event {
                SpeechEvent::Sentence { text } => {
                    first.get_or_insert(now);
                    words.push(text);
                }
                SpeechEvent::Partial { text } if !text.is_empty() => {
                    first.get_or_insert(now);
                    updates += 1;
                }
                SpeechEvent::Failed { message } => panic!("{message}"),
                SpeechEvent::Stopped => {
                    let ms = |d: Duration| d.as_secs_f64() * 1000.;
                    println!(
                        "{}",
                        json!({
                            "engine":if kb {"kb-whisper"} else {"squad"},"clip":clip,"threads":harness_dictation::threads(),
                            "terms":terms, "load":ms(start-loading), "ms":ms(elapsed),
                            "first":first.map(|at|ms(at-start)), "stop":ms(now-stop), "total":ms(now-start),
                            "updates":updates, "maxLag":ms(max_lag), "text":words.join(" ")
                        })
                    );
                    break;
                }
                _ => {}
            }
        }
    }
}
