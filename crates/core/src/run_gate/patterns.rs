use super::*;
use std::sync::OnceLock;

// Keep one ordered list. Identical simultaneous requests join the same
// compilation. An unrelated project's rules never wait on a regex build.
struct Entry {
    patterns: Vec<String>,
    result: OnceLock<Result<Arc<[Regex]>, String>>,
}

#[derive(Default)]
struct Recent(Mutex<Option<Arc<Entry>>>);

impl Recent {
    fn get(&self, patterns: &[String]) -> Result<Arc<[Regex]>, String> {
        let entry = {
            let mut slot = self
                .0
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if let Some(existing) = slot.as_ref()
                && existing.patterns == patterns
            {
                Arc::clone(existing)
            } else {
                let next = Arc::new(Entry {
                    patterns: patterns.to_vec(),
                    result: OnceLock::new(),
                });
                *slot = Some(Arc::clone(&next));
                next
            }
        };
        entry
            .result
            .get_or_init(|| {
                patterns
                    .iter()
                    .map(|pattern| {
                        RegexBuilder::new(pattern)
                            .case_insensitive(true)
                            .build()
                            .map_err(|error| {
                                format!("gate.confirmPatterns has a bad pattern: {error}")
                            })
                    })
                    .collect::<Result<Arc<[_]>, _>>()
            })
            .clone()
    }
}

pub(crate) fn compile(settings: &GateSettings) -> Result<Arc<[Regex]>, String> {
    static LAST: Recent = Recent(Mutex::new(None));
    LAST.get(&settings.confirm_patterns)
}

#[test]
fn simultaneous_admissions_share_only_the_same_ordered_rules() {
    let recent = Recent::default();
    let ready = std::sync::Barrier::new(3);
    let rules = vec!["first".to_owned(), "second".to_owned()];
    let compiled = std::thread::scope(|s| {
        let jobs: Vec<_> = (0..3)
            .map(|_| {
                s.spawn(|| {
                    ready.wait();
                    recent.get(&rules).unwrap()
                })
            })
            .collect();
        jobs.into_iter()
            .map(|j| j.join().unwrap())
            .collect::<Vec<_>>()
    });
    assert!(compiled.iter().all(|item| Arc::ptr_eq(item, &compiled[0])));
    let reversed = recent
        .get(&["second".to_owned(), "first".to_owned()])
        .unwrap();
    assert!(reversed[0].is_match("SECOND"));
    assert!(!compiled[0][0].is_match("SECOND"));
    assert!(recent.get(&["[".to_owned()]).is_err());
    assert!(recent.get(&rules).unwrap()[0].is_match("FIRST"));
}

#[test]
fn changes_and_invalid_patterns_never_use_an_earlier_matcher() {
    let mut settings = GateSettings {
        confirm_patterns: vec!["alpha".into()],
        ..Default::default()
    };
    let first = compile(&settings).unwrap();
    assert!(compile(&settings).unwrap()[0].is_match("ALPHA"));
    settings.confirm_patterns = vec!["beta".into()];
    assert!(!compile(&settings).unwrap()[0].is_match("alpha"));
    assert!(!first[0].is_match("beta"));
    settings.confirm_patterns.push("[".into());
    assert!(compile(&settings).is_err());
    settings.confirm_patterns.clear();
    assert!(compile(&settings).unwrap().is_empty());
}
