use super::*;
use harness_contracts::{MediaGroup, MediaKind};

fn request(path: &str, range: Option<&str>) -> Request<Vec<u8>> {
    let mut builder = Request::builder().uri(format!("http://media.localhost/{path}"));
    if let Some(range) = range {
        builder = builder.header(header::RANGE, range);
    }
    builder.body(Vec::new()).unwrap()
}

fn encode(path: &Path) -> String {
    path.display()
        .to_string()
        .bytes()
        .map(|byte| match byte {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'.' | b'-' | b'_' => {
                (byte as char).to_string()
            }
            other => format!("%{other:02X}"),
        })
        .collect()
}

#[test]
fn spec_68_serves_only_files_the_view_names_and_in_ranges() {
    let dir = tempfile::tempdir().unwrap();
    let shown = dir.path().join("shot.png");
    let hidden = dir.path().join("secret.txt");
    std::fs::write(&shown, b"0123456789").unwrap();
    std::fs::write(&hidden, b"no").unwrap();
    let allowed = Allowed::default();
    let file = MediaFile {
        path: shown.display().to_string(),
        kind: MediaKind::Image,
        bytes: 10,
        shape: None,
    };
    let view_item = ThreadItem::Turn {
        summary: String::new(),
        seconds: None,
        input_tokens: 0,
        output_tokens: 0,
        items: vec![ThreadItem::Agent {
            text: String::new(),
            at: String::new(),
            media: vec![MediaGroup {
                folder: None,
                files: vec![file],
                total: 1,
            }],
            diffs: Vec::new(),
        }],
    };
    let meta: harness_contracts::ThreadMeta = serde_json::from_value(serde_json::json!({
        "id": "t", "title": "t", "provider": "fake", "project": null, "createdAt": "",
        "sessionId": null, "model": null, "thoughtLevel": null, "trust": "standard",
        "pinned": false, "archived": false
    }))
    .unwrap();
    let mut view = harness_core::view::thread_view(meta, &[], Default::default(), false);
    // The image sits inside a folded turn.
    view.items = vec![view_item];
    allowed.allow_view(&view);
    assert!(allowed.check(&shown.display().to_string()).is_ok());
    // Another window reading its own thread leaves this one alone, until many have.
    view.items.clear();
    for other in 1..=OPEN_THREADS {
        assert!(allowed.check(&shown.display().to_string()).is_ok());
        view.meta.id = format!("other-{other}");
        allowed.allow_view(&view);
    }
    assert!(allowed.check(&shown.display().to_string()).is_err());
    allowed.grant(shown.clone());

    let whole = serve(&allowed, &request(&encode(&shown), None));
    assert_eq!(whole.status(), StatusCode::OK);
    assert_eq!(whole.headers()[header::CONTENT_TYPE], "image/png");
    assert_eq!(whole.body(), b"0123456789");

    let part = serve(&allowed, &request(&encode(&shown), Some("bytes=2-4")));
    assert_eq!(part.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(part.body(), b"234");
    assert_eq!(part.headers()[header::CONTENT_RANGE], "bytes 2-4/10");

    let refused = serve(&allowed, &request(&encode(&hidden), None));
    assert_eq!(refused.status(), StatusCode::FORBIDDEN);
    let script = serve(&allowed, &request("%3Cscript%3E", None));
    assert_eq!(
        script.headers()[header::CONTENT_TYPE],
        "text/plain; charset=utf-8"
    );
    assert!(!String::from_utf8_lossy(script.body()).contains("script"));
}

#[test]
fn spec_76_files_require_a_named_path_and_only_the_app_can_read_them() {
    let dir = tempfile::tempdir().unwrap();
    let allowed = Allowed::default();
    for (name, mime) in [
        ("report.PDF", "application/pdf"),
        ("prices.csv", "text/csv"),
        ("prices.tsv", "text/tab-separated-values"),
        ("audio.mp3", "audio/mpeg"),
        ("audio.m4a", "audio/mp4"),
        ("audio.wav", "audio/wav"),
        ("audio.ogg", "audio/ogg"),
        ("notes.md", "text/plain"),
        ("code.ts", "application/octet-stream"),
        ("page.html", "application/octet-stream"),
    ] {
        let path = dir.path().join(name);
        std::fs::write(&path, b"example").unwrap();
        let mut req = request(&encode(&path), None);
        assert_eq!(serve(&allowed, &req).status(), StatusCode::FORBIDDEN);
        allowed.paths().insert(path);
        req.headers_mut()
            .insert(header::ORIGIN, "null".parse().unwrap());
        let response = serve(&allowed, &req);
        assert_eq!(response.headers()[header::CONTENT_TYPE], mime);
        assert!(
            !response
                .headers()
                .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN)
        );
        req.headers_mut()
            .insert(header::ORIGIN, "http://tauri.localhost".parse().unwrap());
        let response = serve(&allowed, &req);
        assert_eq!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
            "http://tauri.localhost"
        );
        assert_eq!(response.body(), b"example");
    }
}

#[test]
fn decodes_paths_and_ranges() {
    assert_eq!(
        percent_decode("C%3A%5Cshots%5Ca%20b.png").as_deref(),
        Some("C:\\shots\\a b.png")
    );
    assert_eq!(percent_decode("%zz"), None);
    assert_eq!(range("bytes=5-", 10), Some((5, 9)));
    assert_eq!(range("bytes=5-99", 10), Some((5, 9)));
    assert_eq!(range("bytes=9-2", 10), None);
}

#[test]
fn a_film_on_a_slide_plays_until_something_else_takes_its_place() {
    let dir = tempfile::tempdir().unwrap();
    let film = dir.path().canonicalize().unwrap().join("demo.mp4");
    std::fs::write(&film, b"0123456789").unwrap();
    let allowed = Allowed::default();
    let request = request(&encode(&film), Some("bytes=4-"));
    assert_eq!(serve(&allowed, &request).status(), StatusCode::FORBIDDEN);
    allowed.play(film.clone());
    let part = serve(&allowed, &request);
    assert_eq!(part.headers()[header::CONTENT_TYPE], "video/mp4");
    assert_eq!(part.body(), b"456789");
    assert!(allowed.check(film.to_str().unwrap()).is_err());
    #[cfg(unix)]
    {
        let secret = dir.path().join("secret.txt");
        std::fs::rename(&film, &secret).unwrap();
        std::os::unix::fs::symlink(&secret, &film).unwrap();
        assert_eq!(serve(&allowed, &request).status(), StatusCode::FORBIDDEN);
    }
}
