use super::*;

/// The `window` settings section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct WindowSettings {
    /// Spec 62: the see-through glass window on Windows 11. Off, the window is solid.
    #[serde(default = "default_true")]
    pub glass: bool,
    /// What the glass is made of. Mica stays smooth while the window moves; Acrylic also blurs
    /// the windows behind, but Windows redraws it late while the window is dragged or resized.
    #[serde(default)]
    pub material: WindowMaterial,
}

/// The Windows 11 backdrop behind the glass window.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum WindowMaterial {
    /// The desktop wallpaper, tinted. Drawn once by Windows, so moving the window costs nothing.
    #[default]
    Mica,
    /// The windows and desktop behind, blurred. Lags while the window is dragged or resized.
    Acrylic,
}

impl WindowMaterial {
    pub const ALL: [WindowMaterial; 2] = [WindowMaterial::Mica, WindowMaterial::Acrylic];
}

impl Default for WindowSettings {
    fn default() -> Self {
        Self {
            glass: true,
            material: WindowMaterial::default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn glass_is_mica_unless_acrylic_is_chosen() {
        let existing: WindowSettings = serde_json::from_str(r#"{"glass": true}"#).unwrap();
        assert_eq!(existing.material, WindowMaterial::Mica);
        let chosen: WindowSettings = serde_json::from_str(r#"{"material": "acrylic"}"#).unwrap();
        assert_eq!(chosen.material, WindowMaterial::Acrylic);
        assert!(chosen.glass);
    }
}

/// How the window is drawn (spec 62), so the UI paints the background the window lacks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct WindowShell {
    /// The desktop shows through the window, blurred (Acrylic on Windows 11).
    pub glass: bool,
    /// The window has no native frame, so the UI draws the window buttons.
    pub custom_frame: bool,
}
