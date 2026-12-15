use super::*;

// Keep only the most recent compilation. Decisions still use the current gate and trust.
static LAST: Mutex<Vec<Regex>> = Mutex::new(Vec::new());

pub(crate) fn compile(settings: &GateSettings) -> Result<Vec<Regex>, String> {
    let patterns = &settings.confirm_patterns;
    {
        let cached = LAST
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if cached
            .iter()
            .map(Regex::as_str)
            .eq(patterns.iter().map(String::as_str))
        {
            return Ok(cached.clone());
        }
    }
    let compiled = patterns
        .iter()
        .map(|pattern| {
            RegexBuilder::new(pattern)
                .case_insensitive(true)
                .build()
                .map_err(|error| format!("gate.confirmPatterns has a bad pattern: {error}"))
        })
        .collect::<Result<Vec<_>, _>>()?;
    LAST.lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone_from(&compiled);
    Ok(compiled)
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
