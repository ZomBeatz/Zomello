//! ZomBeatz Media's push relay: `zomello-server relay`.
//!
//! Phones only take notifications signed with the app maker's keys (Firebase for Android, Apple's for iPhone and
//! iPad), so a Zomello Server someone runs can't send to them itself. Servers send them here (push.rs) and the relay
//! signs them and passes them on. It sees each phone's token and a message locked with that phone's own key, keeps
//! nothing, and logs only counts.
//!
//! Settings (environment):
//!   ZOMELLO_PORT              where it listens (7312)
//!   ZOMELLO_FCM_KEY           the Firebase service account file (JSON), for Android
//!   ZOMELLO_APNS_KEY          the Apple push key file (.p8), for iPhone and iPad
//!   ZOMELLO_APNS_KEY_ID       that key's id
//!   ZOMELLO_APNS_TEAM_ID      the Apple developer team's id
//!   ZOMELLO_APNS_TOPIC        the app's bundle id (com.zombeatz.zomello)
//!   ZOMELLO_RELAY_PROXY=on    it's behind a proxy (Caddy, nginx): count senders by X-Forwarded-For
//!
//! POST /v1/send  {"messages": [{"to": "fcm" | "apns" | "apns-dev", "token", "d", "z", "alert", "tag"}]}
//!   → {"results": [{"ok": true} | {"gone": true} | {"error": "…"}]}, in the same order. "gone": the phone
//!   doesn't take notifications at that token anymore, so the server forgets it.

use crate::net::{self, Reach, H2};
use axum::{
    extract::{ConnectInfo, DefaultBodyLimit, State},
    http::HeaderMap,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use bytes::Bytes;
use hyper::Method;
use ring::{
    rand::SystemRandom,
    signature::{EcdsaKeyPair, RsaKeyPair, ECDSA_P256_SHA256_FIXED_SIGNING, RSA_PKCS1_SHA256},
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
};

const MAX_MESSAGES: usize = 200;
/// Notifications one phone can get in an hour, and one sender can send.
const PER_PHONE: u32 = 120;
const PER_SENDER: u32 = 5000;

struct Fcm {
    project: String,
    email: String,
    token_uri: String,
    key: RsaKeyPair,
    access: tokio::sync::Mutex<Option<(String, i64)>>,
}

struct Apns {
    key: EcdsaKeyPair,
    key_id: String,
    team: String,
    topic: String,
    token: Mutex<Option<(String, i64)>>,
}

#[derive(Default)]
struct Limits {
    hour: i64,
    phones: HashMap<String, u32>,
    senders: HashMap<IpAddr, u32>,
}

impl Limits {
    fn allow(&mut self, now: i64, sender: IpAddr, phone: &str) -> bool {
        if now / 3600 != self.hour {
            *self = Limits { hour: now / 3600, ..Default::default() };
        }
        let s = self.senders.entry(sender).or_default();
        let p = self.phones.entry(crate::sha256_hex(phone)).or_default();
        if *s >= PER_SENDER || *p >= PER_PHONE {
            return false;
        }
        *s += 1;
        *p += 1;
        true
    }
}

struct Relay {
    fcm: Option<Fcm>,
    apns: Option<Apns>,
    behind_proxy: bool,
    limits: Mutex<Limits>,
}

fn setting(name: &str) -> Option<String> {
    crate::env(name).map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

fn load_fcm() -> Result<Option<Fcm>, String> {
    let Some(path) = setting("ZOMELLO_FCM_KEY") else { return Ok(None) };
    let text = std::fs::read_to_string(&path).map_err(|e| format!("Can't read {path}: {e}"))?;
    let v: Value = serde_json::from_str(&text).map_err(|_| format!("{path} isn't a Firebase service account file (JSON)"))?;
    let der = v["private_key"].as_str().and_then(net::pem).ok_or_else(|| format!("{path} has no private_key"))?;
    let key = RsaKeyPair::from_pkcs8(&der).map_err(|e| format!("The key in {path} can't be used: {e}"))?;
    let field = |k: &str| v[k].as_str().map(str::to_string).ok_or_else(|| format!("{path} has no {k}"));
    Ok(Some(Fcm {
        project: field("project_id")?,
        email: field("client_email")?,
        token_uri: v["token_uri"].as_str().unwrap_or("https://oauth2.googleapis.com/token").to_string(),
        key,
        access: tokio::sync::Mutex::new(None),
    }))
}

fn load_apns() -> Result<Option<Apns>, String> {
    let Some(path) = setting("ZOMELLO_APNS_KEY") else { return Ok(None) };
    let text = std::fs::read_to_string(&path).map_err(|e| format!("Can't read {path}: {e}"))?;
    let der = net::pem(&text).ok_or_else(|| format!("{path} isn't an Apple push key (.p8)"))?;
    let key = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &der, &SystemRandom::new()).map_err(|e| format!("The key in {path} can't be used: {e}"))?;
    Ok(Some(Apns {
        key,
        key_id: setting("ZOMELLO_APNS_KEY_ID").ok_or("Set ZOMELLO_APNS_KEY_ID to the key's id")?,
        team: setting("ZOMELLO_APNS_TEAM_ID").ok_or("Set ZOMELLO_APNS_TEAM_ID to the Apple developer team's id")?,
        topic: setting("ZOMELLO_APNS_TOPIC").unwrap_or_else(|| "com.zombeatz.zomello".into()),
        token: Mutex::new(None),
    }))
}

enum Outcome {
    Ok,
    Gone,
    Error(String),
}

impl Outcome {
    fn json(&self) -> Value {
        match self {
            Outcome::Ok => json!({ "ok": true }),
            Outcome::Gone => json!({ "gone": true }),
            Outcome::Error(e) => json!({ "error": e }),
        }
    }
}

impl Fcm {
    /// Google's access token, made with the service account's key (kept until shortly before it expires).
    async fn access_token(&self, fresh: bool) -> Result<String, String> {
        let mut held = self.access.lock().await;
        let now = net::unix_now();
        if let (Some((t, until)), false) = (&*held, fresh) {
            if *until > now + 120 {
                return Ok(t.clone());
            }
        }
        let rng = SystemRandom::new();
        let claims = json!({ "iss": self.email, "scope": "https://www.googleapis.com/auth/firebase.messaging", "aud": self.token_uri, "iat": now, "exp": now + 3600 });
        let assertion = net::jwt(&json!({ "alg": "RS256", "typ": "JWT" }), &claims, |m| {
            let mut sig = vec![0; self.key.public().modulus_len()];
            self.key.sign(&RSA_PKCS1_SHA256, &rng, m, &mut sig).ok()?;
            Some(sig)
        })
        .ok_or("signing failed")?;
        let body = format!("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion={assertion}");
        let r = net::send(Method::POST, &self.token_uri, &[("content-type", "application/x-www-form-urlencoded".into())], body.into_bytes(), Reach::Public).await?;
        let v: Value = serde_json::from_slice(&r.body).unwrap_or_default();
        let token = v["access_token"].as_str().filter(|_| r.ok()).ok_or_else(|| format!("Google said {}: {}", r.status, r.text().chars().take(200).collect::<String>()))?;
        *held = Some((token.to_string(), now + v["expires_in"].as_i64().unwrap_or(3600)));
        Ok(token.to_string())
    }

    async fn send(&self, m: &Value) -> Outcome {
        let body = json!({ "message": {
            "token": m["token"],
            "data": { "d": m["d"], "z": m["z"], "g": m["tag"] },
            "android": { "priority": "HIGH", "ttl": "86400s" },
        } })
        .to_string();
        let url = format!("https://fcm.googleapis.com/v1/projects/{}/messages:send", self.project);
        for attempt in 0..2 {
            let access = match self.access_token(attempt > 0).await {
                Ok(t) => t,
                Err(e) => return Outcome::Error(e),
            };
            let headers = [("authorization", format!("Bearer {access}")), ("content-type", "application/json".into())];
            let r = match net::send(Method::POST, &url, &headers, body.clone().into_bytes(), Reach::Public).await {
                Ok(r) => r,
                Err(e) => return Outcome::Error(e),
            };
            let text = r.text();
            return match r.status {
                200 => Outcome::Ok,
                // An expired access token: once more with a new one.
                401 if attempt == 0 => continue,
                404 => Outcome::Gone,
                400 if text.contains("registration token") => Outcome::Gone,
                403 if text.contains("SENDER_ID_MISMATCH") => Outcome::Gone,
                s => Outcome::Error(format!("Firebase said {s}")),
            };
        }
        Outcome::Error("Firebase didn't take the access token".into())
    }
}

impl Apns {
    /// The token Apple wants with each push, signed with the push key (made again every 40 minutes).
    fn bearer(&self, fresh: bool) -> Option<String> {
        let mut held = self.token.lock().unwrap();
        let now = net::unix_now();
        if let (Some((t, made)), false) = (&*held, fresh) {
            if now - made < 40 * 60 {
                return Some(t.clone());
            }
        }
        let rng = SystemRandom::new();
        let t = net::jwt(&json!({ "alg": "ES256", "kid": self.key_id }), &json!({ "iss": self.team, "iat": now }), |m| self.key.sign(&rng, m).ok().map(|s| s.as_ref().to_vec()))?;
        *held = Some((t.clone(), now));
        Some(t)
    }

    async fn send_all(&self, items: &[(usize, &Value)], out: &mut [Outcome]) {
        for sandbox in [false, true] {
            let mine: Vec<&(usize, &Value)> = items.iter().filter(|(_, m)| (m["to"] == "apns-dev") == sandbox).collect();
            if mine.is_empty() {
                continue;
            }
            let host = if sandbox { "https://api.sandbox.push.apple.com" } else { "https://api.push.apple.com" };
            let mut conn = match H2::connect(host).await {
                Ok(c) => c,
                Err(e) => {
                    for (i, _) in mine {
                        out[*i] = Outcome::Error(e.clone());
                    }
                    continue;
                }
            };
            for (i, m) in mine {
                out[*i] = self.send(&mut conn, m).await;
            }
        }
    }

    async fn send(&self, conn: &mut H2, m: &Value) -> Outcome {
        let body = json!({
            "aps": {
                "alert": { "title": "Zomello", "body": m["alert"] },
                "sound": "default",
                // The app's notification service unlocks the message and shows it instead (NotificationService).
                "mutable-content": 1,
                "thread-id": m["tag"],
            },
            "d": m["d"],
            "z": m["z"],
        })
        .to_string();
        let path = format!("/3/device/{}", m["token"].as_str().unwrap_or_default());
        for attempt in 0..2 {
            let Some(bearer) = self.bearer(attempt > 0) else { return Outcome::Error("signing failed".into()) };
            let headers = [
                ("authorization", format!("bearer {bearer}")),
                ("apns-topic", self.topic.clone()),
                ("apns-push-type", "alert".into()),
                ("apns-priority", "10".into()),
                ("apns-expiration", (net::unix_now() + 86400).to_string()),
                ("content-type", "application/json".into()),
            ];
            let r = match conn.send(Method::POST, &path, &headers, body.clone().into_bytes()).await {
                Ok(r) => r,
                Err(e) => return Outcome::Error(e),
            };
            let reason = serde_json::from_slice::<Value>(&r.body).ok().and_then(|v| v["reason"].as_str().map(str::to_string)).unwrap_or_default();
            return match (r.status, reason.as_str()) {
                (200, _) => Outcome::Ok,
                (403, "ExpiredProviderToken") if attempt == 0 => continue,
                (410, _) | (400, "BadDeviceToken" | "DeviceTokenNotForTopic") => Outcome::Gone,
                (s, why) => Outcome::Error(format!("Apple said {s} {why}")),
            };
        }
        Outcome::Error("Apple didn't take the push key".into())
    }
}

/// Is this message well formed? (The relay passes on nothing else.)
fn well_formed(m: &Value) -> bool {
    let text = |k: &str, max: usize| m[k].as_str().is_some_and(|s| s.len() <= max);
    let token = m["token"].as_str().unwrap_or_default();
    let token_ok = match m["to"].as_str() {
        Some("fcm") => (20..=4096).contains(&token.len()) && token.bytes().all(|c| c.is_ascii_alphanumeric() || b"-_:.".contains(&c)),
        Some("apns" | "apns-dev") => (32..=200).contains(&token.len()) && token.bytes().all(|c| c.is_ascii_hexdigit()),
        _ => false,
    };
    token_ok && text("d", 64) && text("z", 3500) && text("alert", 300) && (m["tag"].is_null() || text("tag", 100)) && m["z"].as_str().and_then(net::unb64).is_some()
}

fn sender(addr: SocketAddr, headers: &HeaderMap, behind_proxy: bool) -> IpAddr {
    if behind_proxy {
        // The proxy adds the address it saw last.
        if let Some(ip) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()).and_then(|v| v.rsplit(',').next()).and_then(|v| v.trim().parse().ok()) {
            return ip;
        }
    }
    addr.ip()
}

async fn send(State(relay): State<Arc<Relay>>, ConnectInfo(addr): ConnectInfo<SocketAddr>, headers: HeaderMap, body: Bytes) -> Response {
    let bad = |m: &str| (hyper::StatusCode::BAD_REQUEST, Json(json!({ "error": m }))).into_response();
    let Ok(v) = serde_json::from_slice::<Value>(&body) else { return bad("Send JSON.") };
    let Some(messages) = v["messages"].as_array().filter(|m| m.len() <= MAX_MESSAGES) else { return bad("Send at most 200 messages.") };
    let from = sender(addr, &headers, relay.behind_proxy);
    let now = net::unix_now();
    let mut out: Vec<Outcome> = Vec::with_capacity(messages.len());
    let mut apple = Vec::new();
    for (i, m) in messages.iter().enumerate() {
        out.push(Outcome::Error("not sent".into()));
        if !well_formed(m) {
            out[i] = Outcome::Error("That message isn't well formed.".into());
        } else if !relay.limits.lock().unwrap().allow(now, from, m["token"].as_str().unwrap_or_default()) {
            out[i] = Outcome::Error("Too many notifications this hour.".into());
        } else if m["to"] == "fcm" {
            out[i] = match &relay.fcm {
                Some(fcm) => fcm.send(m).await,
                None => Outcome::Error("This relay doesn't send to Android.".into()),
            };
        } else if relay.apns.is_some() {
            apple.push((i, m));
        } else {
            out[i] = Outcome::Error("This relay doesn't send to iPhone and iPad.".into());
        }
    }
    if let Some(apns) = &relay.apns {
        apns.send_all(&apple, &mut out).await;
    }
    let sent = out.iter().filter(|o| matches!(o, Outcome::Ok)).count();
    let gone = out.iter().filter(|o| matches!(o, Outcome::Gone)).count();
    println!("relay: {} messages, {sent} sent, {gone} gone, {} not sent", out.len(), out.len() - sent - gone);
    Json(json!({ "results": out.iter().map(Outcome::json).collect::<Vec<_>>() })).into_response()
}

fn router(relay: Relay) -> Router {
    Router::new()
        .route("/v1/send", post(send))
        .route("/health", get(|| async { "ok" }))
        .layer(DefaultBodyLimit::max(1024 * 1024))
        .with_state(Arc::new(relay))
}

/// `zomello-server relay`
pub async fn run() {
    let (fcm, apns) = match (load_fcm(), load_apns()) {
        (Ok(f), Ok(a)) => (f, a),
        (Err(e), _) | (_, Err(e)) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    };
    if fcm.is_none() && apns.is_none() {
        eprintln!("No keys: set ZOMELLO_FCM_KEY (Android) and/or ZOMELLO_APNS_KEY, ZOMELLO_APNS_KEY_ID and ZOMELLO_APNS_TEAM_ID (iPhone and iPad).");
        std::process::exit(1);
    }
    let port: u16 = setting("ZOMELLO_PORT").and_then(|p| p.parse().ok()).unwrap_or(7312);
    let bind = setting("ZOMELLO_BIND").unwrap_or_else(|| "0.0.0.0".into());
    let on = |b: bool| if b { "on" } else { "off" };
    println!("Zomello push relay on port {port}: Android {}, iPhone and iPad {}", on(fcm.is_some()), on(apns.is_some()));
    let relay = Relay { fcm, apns, behind_proxy: setting("ZOMELLO_RELAY_PROXY").is_some_and(|v| matches!(v.to_lowercase().as_str(), "on" | "1" | "true" | "yes")), limits: Mutex::default() };
    let listener = match tokio::net::TcpListener::bind((bind.as_str(), port)).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("Can't listen on {bind}:{port}: {e}");
            std::process::exit(1);
        }
    };
    axum::serve(listener, router(relay).into_make_service_with_connect_info::<SocketAddr>()).await.expect("relay");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_messages_and_limits() {
        let z = net::b64(&[1u8; 40]);
        let ok = json!({ "to": "fcm", "token": "abc:DEF-ghi_jkl.mnopqrstuv", "d": "dev1", "z": z, "alert": "New", "tag": "chat-b" });
        assert!(well_formed(&ok));
        assert!(well_formed(&json!({ "to": "apns", "token": "a1".repeat(32), "d": "dev1", "z": z, "alert": "New" })));
        assert!(!well_formed(&json!({ "to": "apns", "token": "not hex!".repeat(8), "d": "dev1", "z": z, "alert": "New" })));
        assert!(!well_formed(&json!({ "to": "mail", "token": "abc:DEF-ghi_jkl.mnopqrstuv", "d": "dev1", "z": z, "alert": "New" })));
        assert!(!well_formed(&json!({ "to": "fcm", "token": "abc:DEF-ghi_jkl.mnopqrstuv", "d": "dev1", "z": "%%%", "alert": "New" })));

        let mut l = Limits::default();
        let ip: IpAddr = "203.0.113.5".parse().unwrap();
        assert!((0..PER_PHONE).all(|_| l.allow(1000, ip, "phone")));
        assert!(!l.allow(1000, ip, "phone"));
        assert!(l.allow(1000, ip, "other phone"));
        // A new hour starts over.
        assert!(l.allow(1000 + 3600, ip, "phone"));
    }

    #[test]
    fn apple_tokens_are_signed_with_the_push_key() {
        let rng = SystemRandom::new();
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).unwrap();
        let key = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8.as_ref(), &rng).unwrap();
        let public = ring::signature::KeyPair::public_key(&key).as_ref().to_vec();
        let apns = Apns { key, key_id: "KEY1234567".into(), team: "TEAM123456".into(), topic: "com.zombeatz.zomello".into(), token: Mutex::new(None) };
        let t = apns.bearer(false).unwrap();
        assert_eq!(apns.bearer(false).unwrap(), t, "kept for a while");
        let parts: Vec<&str> = t.split('.').collect();
        let header: Value = serde_json::from_slice(&net::unb64(parts[0]).unwrap()).unwrap();
        assert_eq!(header, json!({ "alg": "ES256", "kid": "KEY1234567" }));
        let claims: Value = serde_json::from_slice(&net::unb64(parts[1]).unwrap()).unwrap();
        assert_eq!(claims["iss"], "TEAM123456");
        let check = ring::signature::UnparsedPublicKey::new(&ring::signature::ECDSA_P256_SHA256_FIXED, public);
        assert!(check.verify(format!("{}.{}", parts[0], parts[1]).as_bytes(), &net::unb64(parts[2]).unwrap()).is_ok());
    }
}
