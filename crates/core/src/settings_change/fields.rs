//! What each key of the settings page can hold, read from the settings types, the known
//! providers and the last test, so the page does not keep lists of its own.

use harness_contracts::settings_form::{SettingControl, SettingField, SettingOption};
use harness_contracts::{
    CapabilityMatrix, DictationLanguage, FollowUp, ModelOption, ProviderDefinition, Role,
    SwedishEngine, Trust, WindowMaterial,
};
use serde::Serialize;

use super::*;

/// What the options come from.
struct Known<'a> {
    settings: &'a Settings,
    effective: &'a Value,
    providers: &'a [ProviderDefinition],
    probe: Option<&'a CapabilityMatrix>,
}

impl SettingsFiles {
    /// How to edit each key of `page`, in the same order.
    pub fn fields(
        &self,
        providers: &[ProviderDefinition],
        probe: Option<&CapabilityMatrix>,
    ) -> Result<Vec<SettingField>, String> {
        let settings = crate::settings::load_from(&self.global())?;
        let effective = serde_json::to_value(&settings)
            .map_err(|error| format!("could not encode the settings: {error}"))?;
        let known = Known {
            settings: &settings,
            effective: &effective,
            providers,
            probe,
        };
        Ok(page::keys(&effective)
            .into_iter()
            .map(|key| SettingField {
                control: known.control(&key),
                key,
            })
            .collect())
    }
}

impl Known<'_> {
    fn control(&self, key: &str) -> SettingControl {
        let parts: Vec<&str> = key.split('.').collect();
        match parts.as_slice() {
            ["threads", "defaultTrust"] => values(&Trust::ALL),
            ["threads", "followUp"] => values(&FollowUp::ALL),
            ["dictation", "language"] => values(&DictationLanguage::ALL),
            ["dictation", "swedish"] => SettingControl::Choice {
                options: SwedishEngine::ALL
                    .iter()
                    .filter_map(|(engine, name)| {
                        Some(SettingOption {
                            value: serde_json::to_value(engine).ok()?.as_str()?.to_owned(),
                            name: Some((*name).to_owned()),
                        })
                    })
                    .collect(),
                optional: false,
            },
            ["window", "material"] => values(&WindowMaterial::ALL),
            ["roles", "allowedProviders"] => SettingControl::Many {
                options: self.provider_options(),
            },
            ["roles", "reserveModels"] | ["mcpServers"] | ["projectServers"] => {
                SettingControl::Json
            }
            ["roles", role, "provider"] if Role::from_name(role).is_some() => {
                SettingControl::Choice {
                    options: self.provider_options(),
                    optional: true,
                }
            }
            ["roles", role, "model"] if Role::from_name(role).is_some() => {
                let provider = Role::from_name(role)
                    .and_then(|role| self.settings.roles.get(role))
                    .and_then(|role| role.provider.as_deref());
                self.models(provider, true)
            }
            ["probe", "models", provider] => self.models(Some(provider), false),
            _ => self.by_value(key, get(self.effective, &parts).unwrap_or(&Value::Null)),
        }
    }

    fn by_value(&self, key: &str, value: &Value) -> SettingControl {
        match value {
            Value::Bool(_) => SettingControl::Switch,
            Value::Number(_) => SettingControl::Number {
                min: least(key),
                max: self.most(key),
            },
            Value::String(text) if !text.contains('\n') => SettingControl::Text {
                optional: key.starts_with("checks.commands."),
            },
            Value::Array(items)
                if items
                    .iter()
                    .all(|item| item.as_str().is_some_and(|text| !text.contains('\n'))) =>
            {
                SettingControl::Lines
            }
            _ => SettingControl::Json,
        }
    }

    fn provider_options(&self) -> Vec<SettingOption> {
        self.providers
            .iter()
            .map(|provider| SettingOption {
                value: provider.id.clone(),
                name: None,
            })
            .collect()
    }

    /// The models the last test saw; free text when it saw none or the provider is not fixed.
    /// Workers only get the models kept on the Providers page.
    fn models(&self, provider: Option<&str>, worker: bool) -> SettingControl {
        let choice = self
            .providers
            .iter()
            .find(|known| Some(known.id.as_str()) == provider)
            .and_then(|known| {
                crate::session::worker_choices(
                    self.probe,
                    std::slice::from_ref(known),
                    &self.settings.pickers,
                )
                .pop()
            });
        let models: Vec<ModelOption> = choice
            .map(|choice| {
                if worker {
                    choice.models
                } else {
                    choice.all_models
                }
            })
            .unwrap_or_default();
        if models.is_empty() {
            return SettingControl::Text { optional: true };
        }
        SettingControl::Choice {
            options: models
                .into_iter()
                .map(|model| SettingOption {
                    value: model.id,
                    name: Some(model.name),
                })
                .collect(),
            optional: true,
        }
    }

    /// The largest number the key's type holds, or none when it holds more than a `u32`.
    fn most(&self, key: &str) -> Option<u32> {
        if key == "threads.freshAtPercent" {
            return Some(100);
        }
        let holds = |number: u64| {
            let mut changed = self.effective.clone();
            segments(key)
                .and_then(|parts| set(&mut changed, &parts, number.into()))
                .is_ok()
                && serde_json::from_value::<Settings>(changed).is_ok()
        };
        if holds(u64::from(u32::MAX) + 1) {
            None
        } else if holds(u32::MAX.into()) {
            Some(u32::MAX)
        } else {
            Some(u16::MAX.into())
        }
    }
}

/// The smallest number the key still works with where Harness uses it.
fn least(key: &str) -> u32 {
    match key {
        // `show_html` refuses anything lower.
        "media.renderMaxHeight" => 80,
        "threads.maxParallel"
        | "workers.maxParallel"
        | "threads.historyPageSize"
        | "resources.sampleSeconds"
        | "probe.turnTimeoutSeconds"
        | "probe.cancelTimeoutSeconds" => 1,
        _ => 0,
    }
}

fn values<T: Serialize>(all: &[T]) -> SettingControl {
    SettingControl::Choice {
        options: all
            .iter()
            .filter_map(|value| serde_json::to_value(value).ok())
            .filter_map(|value| value.as_str().map(str::to_owned))
            .map(|value| SettingOption { value, name: None })
            .collect(),
        optional: false,
    }
}
