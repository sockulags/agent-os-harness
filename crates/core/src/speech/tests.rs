use super::*;
use tokio::io::{DuplexStream, Lines};

struct Desk {
    orders: mpsc::Sender<Order>,
    told: Lines<BufReader<DuplexStream>>,
    engine: DuplexStream,
    reports: mpsc::UnboundedReceiver<SpeechEvent>,
    report: Report,
}

fn desk() -> Desk {
    let (stdin, told) = tokio::io::duplex(64 * 1024);
    let (engine, stdout) = tokio::io::duplex(64 * 1024);
    let (orders, inbox) = mpsc::channel(8);
    tokio::spawn(run(None, Box::new(stdin), Box::new(stdout), inbox, true));
    let (sender, reports) = mpsc::unbounded_channel();
    Desk {
        orders,
        told: BufReader::new(told).lines(),
        engine,
        reports,
        report: Arc::new(move |event| {
            let _ = sender.send(event);
        }),
    }
}

impl Desk {
    async fn through_stop(&mut self) -> Vec<SpeechEvent> {
        tokio::time::timeout(Duration::from_secs(5), async {
            let mut heard = Vec::new();
            while heard.last() != Some(&SpeechEvent::Stopped) {
                heard.push(self.reports.recv().await.unwrap());
            }
            heard
        })
        .await
        .expect("speech did not stop")
    }

    async fn start(&mut self) {
        let start = Order::Start {
            language: "sv".into(),
            prompt: "Harness".into(),
            report: self.report.clone(),
        };
        assert!(self.orders.send(start).await.is_ok());
    }
    async fn told(&mut self) -> Value {
        serde_json::from_str(&self.told.next_line().await.unwrap().unwrap()).unwrap()
    }
    async fn say(&mut self, event: Value) {
        let line = format!("{event}\n");
        self.engine.write_all(line.as_bytes()).await.unwrap();
    }
}

/// Answers like the engine's server, and says what it was sent.
async fn server(answers: &'static [&'static str]) -> (u16, mpsc::UnboundedReceiver<Vec<u8>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let (sender, asked) = mpsc::unbounded_channel();
    tokio::spawn(async move {
        for answer in answers {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut got = Vec::new();
            let mut part = [0; 4096];
            while !got.ends_with(b"--\r\n") {
                let size = stream.read(&mut part).await.unwrap();
                assert!(size > 0, "incomplete speech request");
                got.extend_from_slice(&part[..size]);
            }
            let _ = sender.send(got);
            let body = json!({"text": answer}).to_string();
            let reply = format!(
                "HTTP/1.0 200 OK\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(reply.as_bytes()).await.unwrap();
        }
    });
    (port, asked)
}

fn sound(tenths: usize, height: i16) -> Vec<u8> {
    (0..tenths * 1600)
        .flat_map(|at| (if at % 20 < 10 { height } else { -height }).to_le_bytes())
        .collect()
}

#[tokio::test]
async fn each_utterance_gets_its_words_in_order_and_stop_waits_for_the_last() {
    let (port, mut asked) = server(&["Kolla det.", "Ja."]).await;
    let mut desk = desk();
    desk.start().await;
    let configure = desk.told().await;
    // No key: the engine must never type into the window in front.
    assert_eq!(configure["config"]["hotkey"], "");
    assert_eq!(configure["config"]["initial_prompt"], "Harness");
    // Spoken while the model loads, with a click in between.
    let spoken = [
        sound(5, 4000),
        sound(6, 10),
        sound(1, 9000),
        sound(6, 10),
        sound(4, 4000),
    ];
    assert!(
        desk.orders
            .send(Order::Audio(spoken.concat()))
            .await
            .is_ok()
    );
    assert!(desk.orders.send(Order::Stop).await.is_ok());
    desk.say(json!({"event": "model_ready", "device": "cuda"}))
        .await;
    assert_eq!(desk.told().await["cmd"], "serve_transcription");
    desk.say(json!({"event": "ok", "cmd": "serve_transcription", "port": port}))
        .await;
    let heard = desk.through_stop().await;
    let sentence = |text: &str| SpeechEvent::Sentence { text: text.into() };
    let sentences: Vec<_> = heard
        .iter()
        .filter(|event| matches!(event, SpeechEvent::Sentence { .. }))
        .cloned()
        .collect();
    assert_eq!(
        sentences,
        [sentence("Kolla det."), sentence(""), sentence("Ja.")]
    );
    let began = heard
        .iter()
        .filter(|event| **event == SpeechEvent::Voice { on: true })
        .count();
    assert_eq!(began, sentences.len());
    let bytes = asked.recv().await.unwrap();
    let request = String::from_utf8_lossy(&bytes);
    assert!(request.starts_with("POST /v1/audio/transcriptions "));
    assert!(request.contains("name=\"language\"\r\n\r\nsv\r\n"));
}

#[tokio::test]
async fn a_new_session_gets_nothing_from_the_old_one() {
    let (port, mut asked) = server(&["New"]).await;
    let mut desk = desk();
    desk.start().await;
    assert!(
        desk.orders
            .send(Order::Audio([sound(5, 4000), sound(6, 10)].concat()))
            .await
            .is_ok()
    );
    desk.start().await;
    assert!(desk.orders.send(Order::Audio(sound(7, 4000))).await.is_ok());
    assert!(desk.orders.send(Order::Stop).await.is_ok());
    desk.told().await;
    desk.told().await;
    assert!(
        !desk
            .through_stop()
            .await
            .iter()
            .any(|e| matches!(e, SpeechEvent::Sentence { .. }))
    );
    desk.say(json!({"event": "model_ready"})).await;
    desk.say(json!({"event": "ok", "cmd": "serve_transcription", "port": port}))
        .await;
    let said = desk
        .through_stop()
        .await
        .into_iter()
        .filter_map(|event| match event {
            SpeechEvent::Sentence { text } => Some(text),
            _ => None,
        })
        .collect::<Vec<_>>();
    assert_eq!(said, ["New"]);
    let request = asked.recv().await.unwrap();
    let wav = request
        .windows(4)
        .position(|bytes| bytes == b"RIFF")
        .unwrap();
    let length = u32::from_le_bytes(request[wav + 40..wav + 44].try_into().unwrap());
    assert_eq!(length, 7 * 1600 * 2);
    assert_eq!(
        request[wav + 44..wav + 44 + length as usize],
        sound(7, 4000)
    );
}
#[tokio::test]
async fn an_engine_that_stops_is_reported() {
    let mut desk = desk();
    desk.start().await;
    desk.told().await;
    drop(desk.engine);
    assert_eq!(desk.reports.recv().await, Some(SpeechEvent::Loading));
    assert!(matches!(
        desk.reports.recv().await,
        Some(SpeechEvent::Failed { .. })
    ));
}

#[test]
fn the_prompt_holds_each_word_once_and_stays_short() {
    let words = ["Harness", " ", "work-minimal", "Harness"].map(String::from);
    assert_eq!(prompt(&words), "Harness, work-minimal");
    let swedish = ["å".repeat(148), "ä".repeat(150), "ö".repeat(2)];
    assert_eq!(prompt(&swedish), swedish[..2].join(", "));
    let many: Vec<String> = (0..500).map(|at| format!("word{at}")).collect();
    assert!(prompt(&many).len() <= MOST_PROMPT);
}

/// Needs Referat's engine and a 16 kHz mono 16-bit WAV with Swedish speech:
/// `HARNESS_SPEECH_WAV=speech.wav cargo test -p harness-core speech::tests::live -- --ignored --nocapture`
#[tokio::test]
#[ignore = "runs the speech engine"]
async fn live_engine_writes_speech() {
    let wav = std::fs::read(std::env::var("HARNESS_SPEECH_WAV").unwrap()).unwrap();
    let (sender, mut reports) = mpsc::unbounded_channel();
    let from = std::time::Instant::now();
    let speech = Speech::default();
    let report: Report = Arc::new(move |event| {
        println!("{:>6} ms {event:?}", from.elapsed().as_millis());
        let _ = sender.send(event);
    });
    let words = ["Harness".to_owned(), "work-minimal".to_owned()];
    speech.start("sv", &words, report).await.unwrap();
    loop {
        match reports.recv().await.unwrap() {
            SpeechEvent::Ready => break,
            SpeechEvent::Failed { message } => panic!("{message}"),
            _ => {}
        }
    }
    let mut tick = tokio::time::interval(Duration::from_millis(100));
    for packet in wav[44..].chunks(3200) {
        tick.tick().await;
        speech.audio(packet).await.unwrap();
    }
    println!("{:>6} ms all audio sent", from.elapsed().as_millis());
    speech.stop().await;
    let mut said = String::new();
    loop {
        match reports.recv().await.unwrap() {
            SpeechEvent::Sentence { text } => said = format!("{said} {text}"),
            SpeechEvent::Stopped => break,
            SpeechEvent::Failed { message } => panic!("{message}"),
            _ => {}
        }
    }
    assert!(!said.trim().is_empty());
}
