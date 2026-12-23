//! Web Push for one message: RFC 8291 encrypts it for the browser, RFC 8292 signs who sends it.
//! The cryptography itself comes from the RustCrypto crates.
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes128Gcm, Nonce};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as BASE64;
use harness_contracts::PhoneSubscription;
use hkdf::Hkdf;
use p256::ecdsa::signature::Signer;
use p256::ecdsa::{Signature, SigningKey};
use p256::elliptic_curve::Generate;
use p256::elliptic_curve::sec1::ToSec1Point;
use p256::{PublicKey, SecretKey};
use reqwest::Url;
use sha2::Sha256;

/// Every message is padded to this, so its length says nothing about the title.
const PLAIN: usize = 1024;
/// How long a push service may trust one signature. The standard allows a day.
const TOKEN_SECONDS: u64 = 12 * 3600;
/// Push services want to know whom to ask about a sender. Apple refuses one without it.
const CONTACT: &str = "https://github.com/sockulags/agent-os-harness";

/// The push services of Chrome and Android, Firefox, Safari and Edge. A phone names the address
/// this computer calls, so anything else could point into the user's own network.
fn known(host: &str) -> bool {
    matches!(
        host,
        "fcm.googleapis.com" | "updates.push.services.mozilla.com"
    ) || host.ends_with(".push.apple.com")
        || host.ends_with(".notify.windows.com")
}

pub fn endpoint(text: &str) -> Result<Url, String> {
    Url::parse(text)
        .ok()
        .filter(|url| {
            text.len() <= 2048
                && url.scheme() == "https"
                && url.port().is_none()
                && url.username().is_empty()
                && url.password().is_none()
                && url.host_str().is_some_and(known)
        })
        .ok_or_else(|| "Harness does not know this browser's push service.".into())
}

pub fn new_key() -> String {
    BASE64.encode(SecretKey::generate().to_bytes())
}

fn secret(key: &str) -> Result<SecretKey, String> {
    let bytes = BASE64.decode(key).ok();
    bytes
        .and_then(|bytes| SecretKey::from_slice(&bytes).ok())
        .ok_or_else(|| "The key for notifications in remote.json is not valid.".into())
}

/// The key as an uncompressed point, the form browsers use.
fn point(key: &PublicKey) -> Vec<u8> {
    key.to_sec1_point(false).as_bytes().to_vec()
}

pub fn public_key(key: &str) -> Result<String, String> {
    Ok(BASE64.encode(point(&secret(key)?.public_key())))
}

struct Receiver {
    key: PublicKey,
    auth: [u8; 16],
}

fn receiver(subscription: &PhoneSubscription) -> Option<Receiver> {
    let key = BASE64.decode(&subscription.p256dh).ok()?;
    Some(Receiver {
        key: PublicKey::from_sec1_bytes(&key).ok()?,
        auth: BASE64.decode(&subscription.auth).ok()?.try_into().ok()?,
    })
}

/// Whether messages can be encrypted for these keys and sent to this address.
pub fn check(subscription: &PhoneSubscription) -> Result<(), String> {
    endpoint(&subscription.endpoint)?;
    receiver(subscription)
        .map(|_| ())
        .ok_or_else(|| "This browser sent keys that Harness cannot use.".into())
}

fn derive<const N: usize>(salt: &[u8], from: &[u8], info: &[u8]) -> Result<[u8; N], String> {
    let mut out = [0; N];
    Hkdf::<Sha256>::new(Some(salt), from)
        .expand(info, &mut out)
        .map_err(|error| error.to_string())?;
    Ok(out)
}

fn seal(
    to: &Receiver,
    sender: &SecretKey,
    salt: [u8; 16],
    text: &[u8],
    padding: usize,
) -> Result<Vec<u8>, String> {
    let from = point(&sender.public_key());
    let shared = sender.diffie_hellman(&to.key);
    let info = [b"WebPush: info\0", point(&to.key).as_slice(), &from].concat();
    let secret: [u8; 32] = derive(&to.auth, shared.raw_secret_bytes(), &info)?;
    let key: [u8; 16] = derive(&salt, &secret, b"Content-Encoding: aes128gcm\0")?;
    let nonce: [u8; 12] = derive(&salt, &secret, b"Content-Encoding: nonce\0")?;
    // One record. The 2 marks it as the last, and what follows is padding.
    let mut plain = text.to_vec();
    plain.push(2);
    plain.resize(plain.len() + padding, 0);
    let sealed = Aes128Gcm::new(&key.into())
        .encrypt(&Nonce::from(nonce), plain.as_slice())
        .map_err(|_| "could not encrypt a notification")?;
    let size = 4096_u32.to_be_bytes();
    Ok([salt.as_slice(), &size, &[65], &from, &sealed].concat())
}

/// The body of a push request, which only the browser that made the subscription can read.
pub fn encrypt(subscription: &PhoneSubscription, text: &[u8]) -> Result<Vec<u8>, String> {
    let to = receiver(subscription).ok_or("a phone's notification keys are not valid")?;
    let mut salt = [0; 16];
    getrandom::fill(&mut salt).map_err(|error| error.to_string())?;
    let padding = PLAIN
        .checked_sub(text.len())
        .ok_or("a notification is too long")?;
    seal(&to, &SecretKey::generate(), salt, text, padding)
}

/// The `Authorization` header for a push service: a short-lived ES256 token for that service only.
pub fn authorization(key: &str, endpoint: &Url, now: u64) -> Result<String, String> {
    let secret = secret(key)?;
    let claims = serde_json::json!({
        "aud": endpoint.origin().ascii_serialization(),
        "exp": now + TOKEN_SECONDS,
        "sub": CONTACT,
    });
    let head = BASE64.encode(r#"{"typ":"JWT","alg":"ES256"}"#);
    let body = format!("{head}.{}", BASE64.encode(claims.to_string()));
    let signature: Signature = SigningKey::from(&secret).sign(body.as_bytes());
    let signature = BASE64.encode(signature.to_bytes());
    let public = BASE64.encode(point(&secret.public_key()));
    Ok(format!("vapid t={body}.{signature}, k={public}"))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use p256::ecdsa::VerifyingKey;
    use p256::ecdsa::signature::Verifier;

    const PUBLIC: &str =
        "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
    const PRIVATE: &str = "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94";
    const AUTH: &str = "BTBZMqHH6r4Tts7J_aSIgg";

    pub fn subscription(endpoint: &str) -> PhoneSubscription {
        PhoneSubscription {
            endpoint: endpoint.into(),
            p256dh: PUBLIC.into(),
            auth: AUTH.into(),
        }
    }

    /// What the browser does with a body, for the subscription above.
    pub fn open(body: &[u8]) -> Vec<u8> {
        let auth = BASE64.decode(AUTH).unwrap();
        let own = secret(PRIVATE).unwrap();
        let from = PublicKey::from_sec1_bytes(&body[21..86]).unwrap();
        let shared = own.diffie_hellman(&from);
        let info = [
            b"WebPush: info\0".as_slice(),
            &point(&own.public_key()),
            &body[21..86],
        ]
        .concat();
        let ikm: [u8; 32] = derive(&auth, shared.raw_secret_bytes(), &info).unwrap();
        let key: [u8; 16] = derive(&body[..16], &ikm, b"Content-Encoding: aes128gcm\0").unwrap();
        let nonce: [u8; 12] = derive(&body[..16], &ikm, b"Content-Encoding: nonce\0").unwrap();
        let mut plain = Aes128Gcm::new(&key.into())
            .decrypt(&Nonce::from(nonce), &body[86..])
            .unwrap();
        while plain.pop() == Some(0) {}
        plain
    }

    #[test]
    fn the_example_in_rfc_8291_comes_out_byte_for_byte() {
        let to = receiver(&subscription("")).unwrap();
        let sender = secret("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw").unwrap();
        let salt = BASE64.decode("DGv6ra1nlYgDCS1FRnbzlw").unwrap();
        let text = b"When I grow up, I want to be a watermelon";
        let body = seal(&to, &sender, salt.try_into().unwrap(), text, 0).unwrap();
        assert_eq!(
            BASE64.encode(body),
            "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml\
             mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT\
             pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
        );
    }

    #[test]
    fn messages_differ_each_time_but_never_in_length() {
        let to = subscription("");
        let short = encrypt(&to, b"a").unwrap();
        let long = encrypt(&to, "å".repeat(300).as_bytes()).unwrap();
        assert_eq!(short.len(), long.len());
        assert_ne!(short[..86], encrypt(&to, b"a").unwrap()[..86]);
        assert_eq!(open(&short), b"a");
        assert!(encrypt(&to, &[b'a'; PLAIN + 1]).is_err());
    }

    #[test]
    fn the_token_names_the_service_and_verifies_with_the_public_key() {
        let key = new_key();
        let url = endpoint("https://web.push.apple.com/secret-path").unwrap();
        let header = authorization(&key, &url, 1000).unwrap();
        let (token, public) = header
            .strip_prefix("vapid t=")
            .and_then(|rest| rest.split_once(", k="))
            .unwrap();
        assert_eq!(public, public_key(&key).unwrap());
        let (signed, signature) = token.rsplit_once('.').unwrap();
        let point = BASE64.decode(public).unwrap();
        let signature = Signature::from_slice(&BASE64.decode(signature).unwrap()).unwrap();
        VerifyingKey::from_sec1_bytes(&point)
            .unwrap()
            .verify(signed.as_bytes(), &signature)
            .unwrap();
        let (head, claims) = signed.split_once('.').unwrap();
        let read = |part: &str| -> serde_json::Value {
            serde_json::from_slice(&BASE64.decode(part).unwrap()).unwrap()
        };
        assert_eq!(read(head)["alg"], "ES256");
        let claims = read(claims);
        assert_eq!(claims["aud"], "https://web.push.apple.com");
        assert_eq!(claims["exp"], 1000 + TOKEN_SECONDS);
        assert!(claims["sub"].as_str().unwrap().starts_with("https://"));
    }

    #[test]
    fn only_known_push_services_over_https_are_called() {
        for good in [
            "https://web.push.apple.com/a",
            "https://fcm.googleapis.com/fcm/send/a:b",
            "https://updates.push.services.mozilla.com/wpush/v2/a",
            "https://db5p.notify.windows.com/w/?token=a",
        ] {
            assert!(endpoint(good).is_ok(), "{good}");
        }
        for bad in [
            "http://web.push.apple.com/a",
            "https://web.push.apple.com:8443/a",
            "https://user@web.push.apple.com/a",
            "https://web.push.apple.com@127.0.0.1/a",
            "https://push.apple.com.example.net/a",
            "https://evilpush.apple.com/a",
            "https://localhost/a",
            "https://127.0.0.1/a",
            "https://2130706433/a",
            "https://[::1]/a",
            "https://10.0.0.1/a",
            "https://192.168.1.1/a",
            "https://169.254.169.254/latest",
            "https://100.100.100.100/a",
            "https://pc.tailnet.ts.net/a",
            "https://fcm.googleapis.com./a",
            "file:///etc/passwd",
            "",
        ] {
            assert!(endpoint(bad).is_err(), "{bad}");
        }
        let long = format!("https://web.push.apple.com/{}", "a".repeat(2048));
        assert!(endpoint(&long).is_err());
    }

    #[test]
    fn keys_that_are_not_a_browsers_are_refused() {
        let good = subscription("https://web.push.apple.com/a");
        assert!(check(&good).is_ok());
        for (p256dh, auth) in [("", AUTH), ("AAAA", AUTH), (PUBLIC, "AAAA"), (AUTH, PUBLIC)] {
            let bad = PhoneSubscription {
                p256dh: p256dh.into(),
                auth: auth.into(),
                ..good.clone()
            };
            assert!(check(&bad).is_err());
        }
    }
}
