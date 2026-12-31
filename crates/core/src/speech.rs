//! Live speech to text with the engine Referat installs. Harness runs its own copy of the
//! process and talks to it over stdin and stdout, as `dictation-engine/PROTOCOL.md` in Referat
//! describes. The engine gets no key and no microphone here, so it never types into a window.
//! Harness finds the pauses and has each utterance read by the engine's own local server, which
//! every release of the engine has.
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use harness_contracts::SpeechEvent;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::process::{Child, Command};
use tokio::sync::{Mutex, mpsc};
use tokio::task::JoinHandle;

pub mod install;
mod pauses;
use pauses::{Cut, Cutter};

/// The model stays loaded this long after the microphone goes off, so the next start is quick.
const STAY_WARM: Duration = Duration::from_secs(10 * 60);
/// Packets of a tenth of a second. More than this means the engine has stopped reading.
const MOST_PACKETS: usize = 300;
const READ_WITHIN: Duration = Duration::from_secs(60);
/// Unfinished speech is read again after this much more sound.
const GLIMPSE: usize = pauses::RATE * 8 / 10;
/// Whisper reads only a short prompt.
const MOST_PROMPT: usize = 600;

pub type Report = Arc<dyn Fn(SpeechEvent) + Send + Sync>;
type Input = Box<dyn AsyncWrite + Send + Unpin>;
type Output = Box<dyn AsyncRead + Send + Unpin>;

enum Order {
    Start {
        language: String,
        prompt: String,
        report: Report,
    },
    Audio(Vec<u8>),
    Stop,
}

/// The installed engine, the GPU build first.
pub fn program() -> Option<PathBuf> {
    if let Some(own) = std::env::var_os("HARNESS_SPEECH_ENGINE") {
        return Some(PathBuf::from(own)).filter(|path| path.is_file());
    }
    let root = root()?;
    ["dictation-gpu", "dictation-cpu"]
        .iter()
        .map(|kind| root.join(kind).join("viska-engine.exe"))
        .find(|path| path.is_file())
}

fn root() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("referat/local-ai"))
}

#[derive(Default)]
pub struct Speech(Mutex<Option<mpsc::Sender<Order>>>);

impl Speech {
    /// Starts listening. `words` are names the model should spell right.
    pub async fn start(
        &self,
        language: &str,
        words: &[String],
        report: Report,
    ) -> Result<(), String> {
        let language = if language == "en" { "en" } else { "sv" };
        let mut order = Order::Start {
            language: language.into(),
            prompt: prompt(words),
            report,
        };
        let mut engine = self.0.lock().await;
        // A warm engine may have stopped since.
        if let Some(running) = engine.as_ref() {
            match running.send(order).await {
                Ok(()) => return Ok(()),
                Err(mpsc::error::SendError(back)) => order = back,
            }
        }
        let program = program().ok_or(
            "Listening needs the dictation component. Install it in Referat, under Settings.",
        )?;
        let started = spawn(&program)?;
        let sent = started.send(order).await;
        *engine = Some(started);
        sent.map_err(|_| "The speech engine stopped.".into())
    }

    /// Lets go of the running engine, so the next start takes the one installed since.
    pub async fn renew(&self) {
        *self.0.lock().await = None;
    }

    /// 16 kHz mono 16-bit little endian.
    pub async fn audio(&self, pcm: &[u8]) -> Result<(), String> {
        let engine = self.0.lock().await;
        let engine = engine.as_ref().ok_or("The microphone is off.")?;
        engine
            .try_send(Order::Audio(pcm.to_vec()))
            .map_err(|_| "The speech engine fell behind or stopped.".into())
    }

    pub async fn stop(&self) {
        if let Some(engine) = self.0.lock().await.as_ref() {
            let _ = engine.send(Order::Stop).await;
        }
    }
}

fn prompt(words: &[String]) -> String {
    let mut prompt = String::new();
    for word in words.iter().map(|word| word.trim()) {
        if word.is_empty() || prompt.split(", ").any(|known| known == word) {
            continue;
        }
        if prompt.len() + word.len() + 2 > MOST_PROMPT {
            break;
        }
        if !prompt.is_empty() {
            prompt.push_str(", ");
        }
        prompt.push_str(word);
    }
    prompt
}

fn spawn(program: &Path) -> Result<mpsc::Sender<Order>, String> {
    let mut command = Command::new(program);
    harness_acp::no_window_async(&mut command);
    if let Some(folder) = program.parent() {
        command.current_dir(folder);
    }
    if let Some(root) = root() {
        // The models Referat has already downloaded.
        command.env("HF_HOME", root.join("models"));
    }
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| format!("The speech engine did not start: {error}"))?;
    let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
        return Err("The speech engine started without input and output.".into());
    };
    let gpu = program.to_string_lossy().contains("dictation-gpu");
    let (orders, inbox) = mpsc::channel(MOST_PACKETS);
    tokio::spawn(run(
        Some(child),
        Box::new(stdin),
        Box::new(stdout),
        inbox,
        gpu,
    ));
    Ok(orders)
}

/// One microphone session.
struct Session {
    number: u64,
    report: Report,
    language: String,
    cutter: Cutter,
    /// Finished utterances. None was only a click, and still gets its answer in turn.
    queue: VecDeque<Option<Vec<i16>>>,
    /// Which utterance is being spoken, and how much of it has been read so far.
    utterance: u64,
    read: usize,
    stopping: bool,
}

struct Heard {
    session: u64,
    /// The unfinished utterance this is a glimpse of. None is a finished one.
    glimpse: Option<u64>,
    text: Result<String, String>,
}

impl Session {
    fn new(number: u64, language: String, report: Report) -> Self {
        Self {
            number,
            report,
            language,
            cutter: Cutter::default(),
            queue: VecDeque::new(),
            utterance: 0,
            read: 0,
            stopping: false,
        }
    }

    fn take(&mut self, cuts: impl IntoIterator<Item = Cut>) {
        for cut in cuts {
            let on = match cut {
                Cut::Began => {
                    self.utterance += 1;
                    self.read = 0;
                    true
                }
                Cut::Ended(sound) => {
                    self.queue.push_back(sound);
                    false
                }
                Cut::Split(sound) => {
                    self.queue.push_back(Some(sound));
                    self.utterance += 1;
                    self.read = 0;
                    true
                }
            };
            (self.report)(SpeechEvent::Voice { on });
        }
    }

    /// The next sound to read: finished utterances first, then a glimpse of the current one.
    fn next(&mut self) -> Option<(Option<u64>, Vec<i16>)> {
        while let Some(sound) = self.queue.pop_front() {
            if let Some(sound) = sound {
                return Some((None, sound));
            }
            (self.report)(SpeechEvent::Sentence {
                text: String::new(),
            });
        }
        let sound = self.cutter.so_far()?;
        if sound.len() < self.read + GLIMPSE {
            return None;
        }
        self.read = sound.len();
        Some((Some(self.utterance), sound.to_vec()))
    }

    fn done(&self) -> bool {
        self.stopping && self.queue.is_empty()
    }
}

async fn run(
    child: Option<Child>,
    mut stdin: Input,
    stdout: Output,
    mut inbox: mpsc::Receiver<Order>,
    gpu: bool,
) {
    let mut lines = BufReader::new(stdout).lines();
    let mut session: Option<Session> = None;
    let mut port: Option<u16> = None;
    let mut loaded = false;
    let mut count = 0_u64;
    let mut reading: Option<JoinHandle<Heard>> = None;
    let mut problem = "The speech engine stopped.".to_owned();
    loop {
        if reading.is_none()
            && loaded
            && let Some(port) = port
            && let Some(current) = &mut session
        {
            if let Some((glimpse, sound)) = current.next() {
                let (number, language) = (current.number, current.language.clone());
                reading = Some(tokio::spawn(async move {
                    let text = tokio::time::timeout(READ_WITHIN, read(port, &language, &sound))
                        .await
                        .unwrap_or_else(|_| Err("The speech engine did not answer.".into()));
                    Heard {
                        session: number,
                        glimpse,
                        text,
                    }
                }));
            } else if current.done() {
                (current.report)(SpeechEvent::Stopped);
                session = None;
            }
        }
        let idle = tokio::time::sleep(STAY_WARM);
        tokio::select! {
            heard = async { reading.as_mut().expect("guarded").await }, if reading.is_some() => {
                reading = None;
                let Ok(heard) = heard else { continue };
                let Some(current) = session.as_mut().filter(|current| current.number == heard.session) else { continue };
                match (heard.glimpse, heard.text) {
                    (None, Ok(text)) => (current.report)(SpeechEvent::Sentence { text }),
                    (Some(of), Ok(text)) if of == current.utterance && current.cutter.so_far().is_some() => {
                        (current.report)(SpeechEvent::Partial { text });
                    }
                    (Some(_), _) => {}
                    (None, Err(message)) => {
                        (current.report)(SpeechEvent::Failed { message });
                        session = None;
                    }
                }
            }
            line = lines.next_line() => {
                let Ok(Some(line)) = line else { break };
                let Ok(event) = serde_json::from_str::<Value>(&line) else { continue };
                let told = event["message"].as_str().map(str::to_owned);
                let report = match event["event"].as_str() {
                    Some("model_loading") => {
                        loaded = false;
                        SpeechEvent::Loading
                    }
                    Some("model_ready") => {
                        loaded = true;
                        if port.is_none() && write(&mut stdin, json!({"cmd": "serve_transcription"})).await.is_err() {
                            break;
                        }
                        SpeechEvent::Ready
                    }
                    Some("ok") if event["cmd"] == "serve_transcription" => {
                        port = event["port"].as_u64().and_then(|port| u16::try_from(port).ok());
                        continue;
                    }
                    // A new process may succeed, for example when graphics memory is free again.
                    Some("model_failed") => {
                        problem = "The speech model could not be loaded.".into();
                        break;
                    }
                    Some("error") => {
                        problem = told.unwrap_or(problem);
                        break;
                    }
                    _ => continue,
                };
                if let Some(current) = &session {
                    (current.report)(report);
                }
            }
            order = inbox.recv() => match order {
                None => break,
                Some(Order::Start { language, prompt, report }) => {
                    if let Some(old) = session.take() {
                        (old.report)(SpeechEvent::Stopped);
                    }
                    count += 1;
                    report(if loaded { SpeechEvent::Ready } else { SpeechEvent::Loading });
                    session = Some(Session::new(count, language.clone(), report));
                    // No key and no live mode: the engine must never type into the window in front.
                    let mut config = json!({"hotkey": "", "language": language, "initial_prompt": prompt});
                    if gpu {
                        // Half the memory, since Referat may hold a model of its own.
                        config["compute_type"] = json!("int8_float16");
                    }
                    if write(&mut stdin, json!({"cmd": "configure", "config": config})).await.is_err() {
                        break;
                    }
                }
                Some(Order::Audio(pcm)) => {
                    if let Some(current) = session.as_mut().filter(|current| !current.stopping) {
                        let samples: Vec<i16> = pcm.chunks_exact(2).map(|pair| i16::from_le_bytes([pair[0], pair[1]])).collect();
                        let cuts = current.cutter.push(&samples);
                        current.take(cuts);
                    }
                }
                Some(Order::Stop) => {
                    if let Some(current) = &mut session {
                        let last = current.cutter.finish();
                        current.take(last);
                        current.stopping = true;
                    }
                }
            },
            () = idle, if session.is_none() => break,
        }
    }
    // Orders sent from here on fail, so the next start makes a new process.
    drop(inbox);
    if let Some(session) = session {
        (session.report)(SpeechEvent::Failed { message: problem });
    }
    // Closing stdin ends the engine by itself. Dropping the child is the fallback.
    drop(stdin);
    if let Some(mut child) = child {
        let _ = tokio::time::timeout(Duration::from_secs(3), child.wait()).await;
    }
}

async fn write(stdin: &mut Input, message: Value) -> std::io::Result<()> {
    stdin.write_all(format!("{message}\n").as_bytes()).await?;
    stdin.flush().await
}

/// Asks the engine's OpenAI-compatible server on this computer.
async fn read(port: u16, language: &str, sound: &[i16]) -> Result<String, String> {
    let failed = |error: std::io::Error| format!("The speech engine could not be reached: {error}");
    let edge = "harness-speech-7f1b";
    let mut body = Vec::with_capacity(sound.len() * 2 + 600);
    for (name, value) in [("language", language), ("response_format", "json")] {
        body.extend(
            format!(
                "--{edge}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
            )
            .bytes(),
        );
    }
    body.extend(format!("--{edge}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.wav\"\r\nContent-Type: application/octet-stream\r\nContent-Transfer-Encoding: binary\r\n\r\n").bytes());
    body.extend(wav(sound));
    body.extend(format!("\r\n--{edge}--\r\n").bytes());
    let head = format!(
        "POST /v1/audio/transcriptions HTTP/1.0\r\nHost: 127.0.0.1\r\nContent-Type: multipart/form-data; boundary={edge}\r\nContent-Length: {}\r\n\r\n",
        body.len()
    );
    let mut stream = TcpStream::connect(("127.0.0.1", port))
        .await
        .map_err(failed)?;
    stream.write_all(head.as_bytes()).await.map_err(failed)?;
    stream.write_all(&body).await.map_err(failed)?;
    let mut answer = Vec::new();
    stream.read_to_end(&mut answer).await.map_err(failed)?;
    let answer = String::from_utf8_lossy(&answer);
    let (head, body) = answer.split_once("\r\n\r\n").unwrap_or_default();
    let body: Value = serde_json::from_str(body).unwrap_or_default();
    match body["text"].as_str() {
        Some(text) if head.split(' ').nth(1) == Some("200") => Ok(text.trim().to_owned()),
        _ => Err(body["error"]
            .as_str()
            .unwrap_or("The speech engine gave no text.")
            .to_owned()),
    }
}

fn wav(sound: &[i16]) -> Vec<u8> {
    let bytes = (sound.len() * 2) as u32;
    let rate = pauses::RATE as u32;
    let mut file = Vec::with_capacity(sound.len() * 2 + 44);
    file.extend(b"RIFF");
    file.extend((36 + bytes).to_le_bytes());
    file.extend(b"WAVEfmt ");
    file.extend(16_u32.to_le_bytes());
    // PCM, one channel.
    file.extend([1, 0, 1, 0]);
    file.extend(rate.to_le_bytes());
    file.extend((rate * 2).to_le_bytes());
    file.extend([2, 0, 16, 0]);
    file.extend(b"data");
    file.extend(bytes.to_le_bytes());
    file.extend(sound.iter().flat_map(|sample| sample.to_le_bytes()));
    file
}

#[cfg(test)]
mod tests;
