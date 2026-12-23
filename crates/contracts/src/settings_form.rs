//! How the settings page edits each key. The core still checks every change it gets.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// One value a setting can take.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SettingOption {
    pub value: String,
    /// A model's own name. Absent when the page has words for the value.
    pub name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SettingControl {
    Switch,
    /// One of `options`, or nothing when `optional`.
    Choice {
        options: Vec<SettingOption>,
        optional: bool,
    },
    /// Some of `options`, in the order they were picked. Unset means any of them.
    Many {
        options: Vec<SettingOption>,
    },
    /// A whole number. No `max` means the core sets none.
    Number {
        min: u32,
        max: Option<u32>,
    },
    /// Free text. When `optional`, an empty field leaves the key unset.
    Text {
        optional: bool,
    },
    /// Free texts, one per line.
    Lines,
    /// A structure without a form of its own.
    Json,
}

/// One key of the settings page and how to edit it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct SettingField {
    /// A dotted path such as `workers.maxParallel`.
    pub key: String,
    pub control: SettingControl,
}
