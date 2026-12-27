//! Every archive here is hostile or broken, and none may leave a trace in the home.
use super::*;

/// Opens an archive that must be refused, and returns why.
fn refusal(desk: &Desk, file: &Path) -> String {
    desk.write("preferences.md", "Mine");
    let before = desk.files();
    let error = open(&desk.home(), file)
        .err()
        .expect("the archive was accepted");
    assert_eq!(desk.files(), before);
    assert!(leftovers(&desk.home()).is_empty());
    assert!(!desk.dir.path().join("evil").exists());
    error
}

#[test]
fn names_that_lead_elsewhere_are_refused() {
    let desk = Desk::new();
    for name in [
        "../evil",
        "media/x/../../../evil",
        "/evil",
        "C:/evil",
        "C:\\evil",
        "\\\\server\\share\\evil",
        "media\\x\\evil",
        "media/x/NUL",
        "media/x/com1.txt",
        "media/x/a:b",
        "media/x/end.",
        "remote.json",
        "providers.json",
        "evil/x",
        "threads/x/run.json",
        "packages/package-a/.git/hooks/post-checkout",
    ] {
        let file = archive(&desk, &[(name, b"x")]);
        let error = refusal(&desk, &file);
        assert!(error.contains("something else"), "{name}: {error}");
    }
}

#[test]
fn links_folders_and_locked_entries_are_refused() {
    let desk = Desk::new();
    let path = desk.at("backups").join("link.zip");
    let write = |add: &dyn Fn(&mut zip::ZipWriter<File>)| {
        let good = std::fs::read(archive(&desk, &[])).unwrap();
        std::fs::write(&path, good).unwrap();
        let file = File::options().read(true).write(true).open(&path).unwrap();
        let mut zip = zip::ZipWriter::new_append(file).unwrap();
        add(&mut zip);
        zip.finish().unwrap();
    };
    write(&|zip| {
        zip.add_symlink(
            "media/x/a",
            "../../remote.json",
            SimpleFileOptions::default(),
        )
        .unwrap();
    });
    assert!(refusal(&desk, &path).contains("something else"));
    write(&|zip| {
        zip.add_directory("media/x/a", SimpleFileOptions::default())
            .unwrap();
    });
    assert!(refusal(&desk, &path).contains("something else"));
}

#[test]
fn the_same_file_twice_is_refused_in_any_spelling() {
    let desk = Desk::new();
    let file = archive(&desk, &[("media/x/A.png", b"1"), ("media/x/a.png", b"2")]);
    assert!(refusal(&desk, &file).contains("twice"));
    let file = archive(&desk, &[("media/x/a", b"1"), ("media/x/a/b", b"2")]);
    assert!(refusal(&desk, &file).contains("same name"));
    // The writer refuses equal names, so the second one is renamed in the finished file.
    let file = archive(&desk, &[("media/x/a.png", b"1"), ("media/x/b.png", b"2")]);
    let mut bytes = std::fs::read(&file).unwrap();
    let wanted = b"media/x/b.png";
    for at in 0..bytes.len() - wanted.len() {
        if bytes[at..].starts_with(wanted) {
            bytes[at + 8] = b'a';
        }
    }
    std::fs::write(&file, bytes).unwrap();
    assert!(refusal(&desk, &file).contains("twice"));
}

#[test]
fn a_list_of_contents_that_does_not_match_is_refused() {
    let desk = Desk::new();
    let file = archive(&desk, &[("media/x/a.png", b"1")]);
    let mut bytes = std::fs::read(&file).unwrap();
    // The first mention is the file's own header, the second the list.
    let at = bytes
        .windows(13)
        .position(|part| part == b"media/x/a.png")
        .unwrap();
    bytes[at + 8] = b'z';
    std::fs::write(&file, bytes).unwrap();
    assert!(refusal(&desk, &file).contains("list of contents"));
}

#[test]
fn archives_that_unpack_to_too_much_are_refused() {
    let desk = Desk::new();
    let small = |files, bytes, free| Limits {
        files,
        bytes,
        ratio: 10,
        free,
        document: 1000,
    };
    let zeros = vec![0; 100_000];
    let file = archive(&desk, &[("media/x/a", &zeros), ("media/x/b", b"1")]);
    let refused = |limits: Limits| {
        let error = open_within(&desk.home(), &file, &limits).err().unwrap();
        assert!(leftovers(&desk.home()).is_empty());
        error
    };
    assert!(refused(small(2, 1 << 30, 1 << 30)).contains("more than 2 files"));
    assert!(refused(small(9, 50_000, 1 << 30)).contains("more data"));
    // Little packed data for so much unpacked.
    assert!(refused(small(9, 1 << 30, 0)).contains("more data"));
    assert!(open_within(&desk.home(), &file, &small(9, 1 << 30, 1 << 20)).is_ok());

    // A file that promises less than it holds.
    let mut bytes = std::fs::read(&file).unwrap();
    let size = 100_000u32.to_le_bytes();
    for at in 0..bytes.len() - 4 {
        if bytes[at..].starts_with(&size) {
            bytes[at..at + 4].copy_from_slice(&10u32.to_le_bytes());
        }
    }
    std::fs::write(&file, bytes).unwrap();
    let error = open_within(&desk.home(), &file, &small(9, 1 << 30, 1 << 20))
        .err()
        .unwrap();
    assert!(
        error.contains("larger than it says") || error.contains("not a complete"),
        "{error}"
    );
    assert!(leftovers(&desk.home()).is_empty());
}

#[test]
fn damaged_and_foreign_files_are_refused() {
    let (from, _) = full();
    let good = std::fs::read(from.export()).unwrap();
    let desk = Desk::new();
    let file = desk.at("backups").join("bad.zip");
    std::fs::write(&file, &good[..good.len() / 2]).unwrap();
    assert!(refusal(&desk, &file).contains("not a complete"));
    std::fs::write(&file, "no zip").unwrap();
    assert!(refusal(&desk, &file).contains("not a complete"));
    let file = raw(&desk, &[("media/x/a", b"x")]);
    assert!(refusal(&desk, &file).contains("not a complete"));
    // One changed byte in a stored picture.
    let file = archive(&desk, &[("media/x/a.png", b"picture-picture")]);
    let mut bytes = std::fs::read(&file).unwrap();
    let at = bytes
        .windows(13)
        .position(|part| part == b"media/x/a.png")
        .unwrap();
    bytes[at + 15] ^= 0xff;
    std::fs::write(&file, bytes).unwrap();
    assert!(refusal(&desk, &file).contains("not a complete"));
}

#[test]
fn a_newer_format_asks_for_an_update_and_missing_files_are_noticed() {
    let desk = Desk::new();
    let newer = br#"{"format": 99, "harnessVersion": "9.0.0", "other": true}"#;
    let error = refusal(&desk, &raw(&desk, &[(MANIFEST, newer)]));
    assert!(
        error.contains("9.0.0") && error.contains("Update Harness"),
        "{error}"
    );
    let fewer = json!({"format": 1, "harnessVersion": "0.0.1", "home": "/h",
        "createdAt": "2026-12-20T10:00:00.000Z", "files": 2, "bytes": 1})
    .to_string();
    let file = raw(&desk, &[(MANIFEST, fewer.as_bytes()), ("media/x/a", b"x")]);
    assert!(refusal(&desk, &file).contains("not a complete"));
}

#[test]
fn contents_harness_cannot_read_are_refused_before_anything_changes() {
    let desk = Desk::new();
    let skill = json!({"versions": {"evil": [{"markdown": "x", "directory": "../../evil"}]}});
    let bad_schedule = json!({"schedules": [schedule("../x", "m")], "watches": []});
    let meta = json!({"id": "other", "title": "t", "provider": "p", "project": null,
        "createdAt": "2026-12-20T10:00:00.000Z"});
    for (name, text) in [
        ("settings.json", "[".to_owned()),
        (
            "settings.json",
            r#"{"workers": {"maxParallel": "many"}}"#.into(),
        ),
        ("automations.json", "{}}".into()),
        ("automations.json", bad_schedule.to_string()),
        ("skill-library.json", skill.to_string()),
        ("project-memory/a/decisions.json", "7".into()),
        ("threads/t1/meta.json", meta.to_string()),
        ("threads/t1/ledger.jsonl", "x\n".into()),
    ] {
        let file = archive(&desk, &[(name, text.as_bytes())]);
        let error = refusal(&desk, &file);
        assert!(error.contains("does not accept"), "{name}: {error}");
    }
    let file = archive(
        &desk,
        &[
            ("threads/t1/meta.json", meta.to_string().as_bytes()),
            ("threads/t1/ledger.jsonl", b""),
        ],
    );
    assert!(refusal(&desk, &file).contains("t1"));
    let id = desk.thread("Valid metadata", vec![]);
    let valid = desk.read(&format!("threads/{id}/meta.json"));
    let file = archive(
        &desk,
        &[
            (&format!("threads/{id}/meta.json"), valid.as_bytes()),
            (&format!("threads/{id}/ledger.jsonl"), b"x\n"),
        ],
    );
    let error = refusal(&desk, &file);
    assert!(error.contains("line 1 cannot be read"), "{error}");
}
