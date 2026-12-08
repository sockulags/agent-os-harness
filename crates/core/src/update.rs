//! Checks an update the same way the app's updater does: a minisign signature from the key
//! built into the app, bound to the version the manifest announces.

use std::collections::BTreeMap;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use minisign_verify::{PublicKey, Signature};
use serde::{Deserialize, Serialize};

/// The static update manifest (`latest.json`) the app's updater reads.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifest {
    pub version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pub_date: Option<String>,
    pub platforms: BTreeMap<String, Platform>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Platform {
    pub signature: String,
    pub url: String,
}

pub const WINDOWS_PLATFORM: &str = "windows-x86_64";

fn decode(text: &str, what: &str) -> Result<String, String> {
    let bytes = STANDARD
        .decode(text.trim())
        .map_err(|error| format!("{what} is not base64: {error}"))?;
    String::from_utf8(bytes).map_err(|_| format!("{what} is not text"))
}

/// Refuses data whose signature is not from `public_key`, or that was signed for another
/// version than `version`. Both keys and signatures are base64 as Tauri writes them.
pub fn verify(data: &[u8], signature: &str, public_key: &str, version: &str) -> Result<(), String> {
    let public_key = PublicKey::decode(&decode(public_key, "the public key")?)
        .map_err(|error| format!("the public key is not a minisign key: {error}"))?;
    let signature = Signature::decode(&decode(signature, "the signature")?)
        .map_err(|error| format!("the signature is not a minisign signature: {error}"))?;
    public_key
        .verify(data, &signature, true)
        .map_err(|error| format!("the signature does not match: {error}"))?;
    let signed = signature
        .trusted_comment()
        .split('\t')
        .find_map(|field| field.strip_prefix("version:"))
        .ok_or("the signature does not say which version it was signed for")?;
    if signed.trim_start_matches('v') != version.trim_start_matches('v') {
        return Err(format!(
            "the signature is for version {signed}, not {version}"
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/update");

    fn fixture(name: &str) -> Vec<u8> {
        std::fs::read(format!("{FIXTURES}/{name}")).unwrap()
    }

    fn text(name: &str) -> String {
        String::from_utf8(fixture(name)).unwrap()
    }

    #[test]
    fn accepts_the_signed_installer() {
        let result = verify(
            &fixture("installer.bin"),
            &text("installer.bin.sig"),
            &text("test-key.pub"),
            "0.2.0",
        );
        assert_eq!(result, Ok(()));
    }

    #[test]
    fn refuses_a_tampered_installer() {
        let mut data = fixture("installer.bin");
        data[0] ^= 0x01;
        let error = verify(
            &data,
            &text("installer.bin.sig"),
            &text("test-key.pub"),
            "0.2.0",
        )
        .unwrap_err();
        assert!(error.contains("does not match"), "{error}");
    }

    #[test]
    fn refuses_a_signature_for_another_version() {
        let error = verify(
            &fixture("installer.bin"),
            &text("installer.bin.sig"),
            &text("test-key.pub"),
            "0.3.0",
        )
        .unwrap_err();
        assert!(error.contains("version 0.2.0, not 0.3.0"), "{error}");
    }

    #[test]
    fn refuses_another_key() {
        // A different minisign public key, base64 encoded as Tauri stores it.
        let other = STANDARD.encode(
            "untrusted comment: minisign public key: 0000000000000000\n\
             RWQAAAAAAAAAAADhB3Yx6v4Ihe9UBq6tqm4qrVK+FFE0k9H0UX+iZmIs7kTUN8Kq9h7d\n",
        );
        assert!(
            verify(
                &fixture("installer.bin"),
                &text("installer.bin.sig"),
                &other,
                "0.2.0"
            )
            .is_err()
        );
    }
}
