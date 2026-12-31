use super::*;
use harness_contracts::ProviderReport;
use harness_contracts::settings_form::{SettingControl, SettingField};
use serde_json::json;

fn fields(
    files: &SettingsFiles,
    probe: Option<&harness_contracts::CapabilityMatrix>,
) -> Vec<SettingField> {
    files.fields(&crate::providers::builtin(), probe).unwrap()
}

fn control(fields: &[SettingField], key: &str) -> SettingControl {
    let field = fields.iter().find(|field| field.key == key);
    field.unwrap_or_else(|| panic!("no {key}")).control.clone()
}

fn options(control: SettingControl) -> Vec<String> {
    match control {
        SettingControl::Choice { options, .. } | SettingControl::Many { options } => {
            options.into_iter().map(|option| option.value).collect()
        }
        other => panic!("no options: {other:?}"),
    }
}

/// Every option and limit offered must be one the core takes, and the core must refuse what
/// lies past a type's limit.
#[test]
fn the_core_takes_every_value_the_page_offers() {
    let home = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    let page = files.page().unwrap();
    let all = fields(&files, None);
    assert_eq!(
        page.values.iter().map(|v| &v.key).collect::<Vec<_>>(),
        all.iter().map(|field| &field.key).collect::<Vec<_>>()
    );
    for (field, now) in all.iter().zip(&page.values) {
        if now.locked {
            continue;
        }
        let key = field.key.as_str();
        let offered: Vec<Value> = match &field.control {
            SettingControl::Switch => vec![json!(true), json!(false)],
            SettingControl::Choice { options, .. } => {
                options.iter().map(|option| json!(option.value)).collect()
            }
            SettingControl::Many { options } => {
                vec![options.iter().map(|option| json!(option.value)).collect()]
            }
            SettingControl::Number { min, max } => {
                let default: u64 = serde_json::from_str(&now.value).unwrap();
                assert!(default >= u64::from(*min), "{key}");
                if let Some(max) = max {
                    assert!(default <= u64::from(*max), "{key}");
                    if *max == u32::MAX {
                        let above = json!(u64::from(*max) + 1);
                        assert!(files.change(user(key, above)).is_err(), "{key}");
                    }
                }
                std::iter::once(json!(min))
                    .chain(max.map(|max| json!(max)))
                    .collect()
            }
            SettingControl::Text { .. } => vec![json!("text")],
            SettingControl::Lines => vec![json!(["one", "two"])],
            SettingControl::Json => Vec::new(),
        };
        for value in offered {
            files
                .change(user(key, value))
                .unwrap_or_else(|error| panic!("{key}: {error}"));
        }
        files.change(user(key, Value::Null)).unwrap();
    }
}

#[test]
fn known_values_come_from_the_types_and_the_providers() {
    let home = tempfile::tempdir().unwrap();
    let all = fields(&SettingsFiles::new(home.path()), None);
    assert_eq!(
        options(control(&all, "threads.defaultTrust")),
        ["ask", "standard", "full"]
    );
    assert_eq!(
        options(control(&all, "threads.followUp")),
        ["steer", "queue"]
    );
    assert_eq!(
        options(control(&all, "window.material")),
        ["mica", "acrylic"]
    );
    assert_eq!(options(control(&all, "dictation.language")), ["sv", "en"]);
    assert_eq!(control(&all, "dictation.enabled"), SettingControl::Switch);
    assert_eq!(
        options(control(&all, "dictation.swedish")),
        ["tinyAsr", "kbWhisperSmall", "kbWhisperLarge"]
    );
    for key in ["roles.builder.provider", "roles.allowedProviders"] {
        assert_eq!(options(control(&all, key)), ["claude", "codex", "gemini"]);
    }
    let number = |key| match control(&all, key) {
        SettingControl::Number { min, max } => (min, max),
        other => panic!("{key}: {other:?}"),
    };
    assert_eq!(number("workers.maxParallel"), (1, Some(u32::MAX)));
    assert_eq!(number("threads.freshAtPercent"), (0, Some(100)));
    assert_eq!(number("mcp.port"), (0, Some(65535)));
    assert_eq!(number("agents.idleStopSeconds"), (0, None));
    assert_eq!(control(&all, "gate.confirmPatterns"), SettingControl::Lines);
    assert_eq!(control(&all, "mcpServers"), SettingControl::Json);
}

#[test]
fn a_role_offers_its_providers_models_once_they_are_known() {
    let home = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    let report: ProviderReport = serde_json::from_value(json!({
        "provider": "codex", "command": "", "status": "ready", "statusDetail": "",
        "agent": null, "protocolVersion": 1, "loadSession": true, "modes": [], "gateMode": null,
        "models": [{"id": "small", "name": "Small"}, {"id": "large", "name": "Large"}],
        "checks": [], "peakMemoryBytes": null, "cpuTimeMs": null,
    }))
    .unwrap();
    let probe = harness_contracts::CapabilityMatrix {
        date: String::new(),
        os: String::new(),
        harness_version: String::new(),
        providers: vec![report],
    };
    let text = SettingControl::Text { optional: true };
    let model = "roles.builder.model";
    assert_eq!(control(&fields(&files, Some(&probe)), model), text);
    let page = files.page().unwrap();
    let unset = page.values.iter().find(|value| value.key == model).unwrap();
    assert_eq!((unset.value.as_str(), unset.in_file), ("null", false));

    files
        .change(user("roles.builder.provider", json!("codex")))
        .unwrap();
    assert_eq!(control(&fields(&files, None), model), text);
    let offered = options(control(&fields(&files, Some(&probe)), model));
    assert_eq!(offered, ["small", "large"]);
    files
        .change(user("pickers.codex.models", json!(["large"])))
        .unwrap();
    let offered = options(control(&fields(&files, Some(&probe)), model));
    assert_eq!(offered, ["large"]);
}

#[test]
fn the_first_language_choice_is_remembered_even_when_it_is_the_default() {
    let home = tempfile::tempdir().unwrap();
    let files = SettingsFiles::new(home.path());
    let setting = |key: &str| {
        files
            .page()
            .unwrap()
            .values
            .into_iter()
            .find(|row| row.key == key)
            .unwrap()
    };

    assert_eq!(setting("dictation.enabled").value, "true");
    assert!(!setting("dictation.language").in_file);
    files
        .change(user("dictation.language", json!("sv")))
        .unwrap();
    assert!(setting("dictation.language").in_file);
    assert_eq!(setting("dictation.language").value, r#""sv""#);
    files
        .change(user("dictation.enabled", json!(false)))
        .unwrap();
    assert_eq!(setting("dictation.enabled").value, "false");
}
