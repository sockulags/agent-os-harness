use super::*;

/// A second thread starts at HEAD. Copying a live checkout could capture half an edit.
/// Persist the actual folder in thread metadata so reopening never redirects edits.
pub fn thread_directory(
    project: &Path,
    occupied: &[&Path],
    home: &Path,
    new_thread: bool,
) -> Result<PathBuf, String> {
    thread_directory_with_settings(project, occupied, home, new_thread, &Default::default())
}

pub fn checkout_in_use(project: &Path, occupied: &[&Path]) -> Result<bool, String> {
    Ok(overlap(project, occupied, true)?.is_some())
}

struct Checkout {
    folder: PathBuf,
    boundary: PathBuf,
    root: Option<PathBuf>,
    ceiling: Option<std::ffi::OsString>,
}

fn resolve(path: &Path) -> Result<PathBuf, String> {
    path.canonicalize()
        .map_err(|e| format!("Cannot resolve {}: {e}", path.display()))
}

fn overlap(
    project: &Path,
    occupied: &[&Path],
    allow_exact: bool,
) -> Result<Option<Checkout>, String> {
    if occupied.is_empty() {
        return Ok(None);
    }
    let folder = resolve(project)?;
    // With several active projects, the exact owner need not come first.
    // Skip Git discovery, but preserve the traversal order and errors for
    // earlier paths. Only a confirmed conventional root can use this path.
    let ceiling = if allow_exact && super::exact::known_root(project, occupied) {
        super::exact::ceiling(&folder)
    } else {
        None
    };
    let (root, boundary) = if ceiling.is_some() {
        (Some(project.to_owned()), folder.clone())
    } else {
        let root = super::discovery::top(project, &folder);
        let boundary = match &root {
            Some(path) => resolve(path)?,
            None => folder.clone(),
        };
        (root, boundary)
    };
    let mut shared = false;
    for path in occupied {
        if ceiling.is_some() && *path == project {
            shared = true;
            break;
        }
        let other = resolve(path)?;
        if other.starts_with(&boundary) || boundary.starts_with(&other) {
            shared = true;
            break;
        }
    }
    Ok(shared.then_some(Checkout {
        folder,
        boundary,
        root,
        ceiling,
    }))
}

pub fn thread_directory_with_settings(
    project: &Path,
    occupied: &[&Path],
    home: &Path,
    new_thread: bool,
    threads: &harness_contracts::ThreadsSettings,
) -> Result<PathBuf, String> {
    thread_directory_with_policy(project, occupied, home, new_thread, || threads.clone())
}

/// Read current contention after Git resolves the source and before applying
/// project settings. Other starts may have reserved slots during discovery.
pub fn thread_directory_with_policy(
    project: &Path,
    occupied: &[&Path],
    home: &Path,
    new_thread: bool,
    policy: impl FnOnce() -> harness_contracts::ThreadsSettings,
) -> Result<PathBuf, String> {
    thread_directory_for_agent(project, occupied, home, new_thread, None, policy)
}

/// A rejected start must not write a providers file or allocate a worktree.
/// Provider selection is checked again with global and local policy after Git.
pub fn thread_directory_for_agent(
    project: &Path,
    occupied: &[&Path],
    home: &Path,
    new_thread: bool,
    provider: Option<&str>,
    policy: impl FnOnce() -> harness_contracts::ThreadsSettings,
) -> Result<PathBuf, String> {
    let default_gate = harness_contracts::GateSettings::default();
    thread_directory_for_session(
        project,
        occupied,
        home,
        new_thread,
        provider.map(|p| (p, &default_gate)),
        policy,
    )
}

/// Check the effective confirmation rules before writing a copy. Carry only
/// the local provider restriction into the sidecar, as before.
pub fn thread_directory_for_session(
    project: &Path,
    occupied: &[&Path],
    home: &Path,
    new_thread: bool,
    agent: Option<(&str, &harness_contracts::GateSettings)>,
    policy: impl FnOnce() -> harness_contracts::ThreadsSettings,
) -> Result<PathBuf, String> {
    let checkout = overlap(project, occupied, new_thread)?;
    let Some(Checkout {
        folder,
        boundary,
        root,
        ceiling,
    }) = checkout
    else {
        return Ok(project.to_owned());
    };
    if !new_thread {
        return Err("Another thread is using this checkout. Start a new thread for an isolated copy or wait for it to finish.".into());
    }
    let root = root.ok_or("This folder is in use. Parallel work in the same folder needs a Git repository with a commit.")?;
    let relative = folder.strip_prefix(&boundary).map_err(|e| e.to_string())?;
    if !relative.as_os_str().is_empty() {
        let object = format!("HEAD:{}", relative.to_string_lossy().replace('\\', "/"));
        git(&root, &["cat-file", "-e", &object])
            .map_err(|_| "The selected subfolder is not in HEAD.")?;
    }
    let parent = super::location::parent(home, &boundary)?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let suffix = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let target = parent.join(format!(
        "thread-{stamp:x}-{:x}-{suffix:x}",
        std::process::id()
    ));
    // The local provider policy may be ignored by Git. Keep it outside the checkout.
    let mut base = harness_contracts::Settings {
        threads: policy(),
        ..Default::default()
    };
    if let Some((_, gate)) = agent {
        base.gate.clone_from(gate);
    }
    let settings = crate::settings::for_project(&base, project)?;
    if let Some((provider, _)) = agent {
        crate::settings::check_provider(&settings, provider)?;
        crate::run_gate::compile(&settings.gate)?;
    }
    let allowed = settings.roles.allowed_providers;
    if let Some(allowed) = allowed {
        let policy = serde_json::to_vec(&allowed).map_err(|e| e.to_string())?;
        std::fs::write(target.with_extension("providers.json"), policy)
            .map_err(|e| e.to_string())?;
    }
    let add = || {
        super::command::add_worktree(
            &root,
            ceiling.clone(),
            &[
                "-c",
                &format!("checkout.workers={}", settings.threads.checkout_workers),
                "worktree",
                "add",
                "--detach",
                "--quiet",
                &target.to_string_lossy(),
                "HEAD",
            ],
        )
    };
    if let Err(error) = add() {
        if !sibling_registered(&root, &target, &error) {
            return Err(error);
        }
        add()?;
    }
    Ok(target.join(relative))
}

// Git can enumerate a sibling between creating its admin directory and closing
// commondir. Only repeat a failed registration before our checkout has started.
fn sibling_registered(root: &Path, target: &Path, error: &str) -> bool {
    let Some((_, failure)) = error.split_once(" failed: fatal: failed to read .git/worktrees/")
    else {
        return false;
    };
    let Some((name, reason)) = failure.split_once("/commondir: ") else {
        return false;
    };
    let Some(id) = name.strip_prefix("thread-") else {
        return false;
    };
    let mut fields = id.split('-');
    if !matches!(
        reason,
        "No error" | "No such file or directory" | "Permission denied"
    ) || !(0..3).all(|_| {
        fields
            .next()
            .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_hexdigit()))
    }) || fields.next().is_some()
    {
        return false;
    }
    let entries = root.join(".git/worktrees");
    let Some(own) = target.file_name() else {
        return false;
    };
    own != name
        && matches!(target.try_exists(), Ok(false))
        && matches!(entries.join(own).try_exists(), Ok(false))
        && std::fs::read_to_string(entries.join(name).join("commondir"))
            .is_ok_and(|s| s.trim() == "../..")
}

#[test]
fn sibling_recovery_requires_a_finished_peer_and_an_unstarted_checkout() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let entries = root.join(".git/worktrees");
    let peer = entries.join("thread-aba-12-1");
    let target = root.join("thread-aba-12-2");
    let error = "git worktree add failed: fatal: failed to read .git/worktrees/thread-aba-12-1/commondir: No error";
    let recover = |e: &str| sibling_registered(root, &target, e);
    std::fs::create_dir_all(&peer).unwrap();
    assert!(!recover(error));
    std::fs::write(peer.join("commondir"), "../..\n").unwrap();
    assert!(recover(error));
    assert!(!recover(
        "git worktree add failed: fatal: invalid reference: HEAD"
    ));
    assert!(!recover(&error.replace("No error", "Input/output error")));
    assert!(!recover(&error.replace("aba", "../aba")));
    assert!(!sibling_registered(
        root,
        &root.join("thread-aba-12-1"),
        error
    ));
    std::fs::create_dir(entries.join("thread-aba-12-2")).unwrap();
    assert!(!recover(error));
    let created = root.join("thread-aba-12-3");
    std::fs::create_dir(&created).unwrap();
    assert!(!sibling_registered(root, &created, error));
}

/// Removes a parallel thread's copy once nothing in it can be lost: no uncommitted or
/// untracked files, and its commit is reachable from a branch or tag. Returns whether the
/// copy is gone. Anything else stays for Lucas to bring back by hand.
pub fn release_thread_copy(directory: &Path) -> Result<bool, String> {
    let Some(root) = thread_root(directory) else {
        return Ok(false);
    };
    let policy = root.with_extension("providers.json");
    if !root.exists() {
        let _ = std::fs::remove_file(policy);
        return Ok(true);
    }
    let changes = git(root, &["status", "--porcelain", "--untracked-files=all"])?;
    if !changes.trim().is_empty() {
        return Ok(false);
    }
    let head = git(root, &["rev-parse", "HEAD"])?;
    let refs = git(
        root,
        &[
            "for-each-ref",
            "--contains",
            head.trim(),
            "--format=%(refname)",
        ],
    )?;
    if refs.trim().is_empty() {
        return Ok(false);
    }
    let origin = origin_project(root);
    if origin == root {
        return Ok(false);
    }
    git(&origin, &["worktree", "remove", &root.to_string_lossy()])?;
    let _ = std::fs::remove_file(policy);
    Ok(true)
}

#[test]
fn no_worker_policy_is_needed_for_an_unshared_folder() {
    let folder = tempfile::tempdir().unwrap();
    let dir = folder.path();
    let selected =
        thread_directory_with_policy(dir, &[], dir, true, || panic!("no checkout required"));
    assert_eq!(selected.unwrap(), dir);
}

#[test]
fn provider_policy_refusal_writes_no_checkout_or_sidecar() {
    let tmp = tempfile::tempdir().unwrap();
    let source = tmp.path().join("project");
    std::fs::create_dir_all(source.join(".harness")).unwrap();
    git(&source, &["init", "-q"]).unwrap();
    std::fs::write(
        source.join(".harness/settings.json"),
        r#"{"roles":{"allowedProviders":["allowed"]}}"#,
    )
    .unwrap();
    let error = thread_directory_for_agent(
        &source,
        &[&source],
        tmp.path(),
        true,
        Some("other"),
        Default::default,
    )
    .unwrap_err();
    assert!(error.contains("excludes other"), "{error}");
    assert_eq!(
        std::fs::read_dir(tmp.path().join("thread-worktrees"))
            .unwrap()
            .count(),
        0
    );
    assert!(!source.join(".git/worktrees").exists());
}
