//! Notifications while Zomello is closed ("push").
//!
//! A device that wants them signs up (POST /api/me/push) for its session, with:
//!  - where to send them: a browser's push address ("web"), or a phone's token from Google ("fcm") or Apple
//!    ("apns", or "apns-dev" for test builds);
//!  - a key: the browser's own keys (the push is encrypted for it, RFC 8291), or a key the phone made, so nobody
//!    on the way (the relay, Google, Apple) can read what a notification says;
//!  - its wording, in its language (this server fills in the names and titles), and its time zone (quiet hours).
//!
//! Signing out, or the session ending, removes it; so does a push service saying the address is gone.
//!
//! What's pushed follows Settings > Notifications the way the app does (notifications.ts, with the same Basic
//! levels from notifyLevels.json): Notify pushes, Inbox only and Off don't, quiet hours hold them, and each chat's
//! bell counts. The device stays quiet itself while Zomello is in front (the app shows a note instead).
//!
//! Browsers get pushes straight from this server. Phones only accept pushes signed with ZomBeatz Media's keys, so
//! those go through ZomBeatz Media's relay (relay.rs; `ZOMELLO_PUSH_RELAY`, or turned off in Admin), which only
//! sees the phone's token and the locked message.

use crate::{access, auth, db, err, net, now, social, ApiResult, App};
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use hyper::Method;
use ring::{
    aead, agreement, hkdf,
    rand::{SecureRandom, SystemRandom},
    signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_FIXED_SIGNING},
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::{collections::BTreeSet, sync::LazyLock};

/// ZomBeatz Media's relay for phones.
pub const DEFAULT_RELAY: &str = "https://push.zombeatzmedia.com";

/// Where phones' notifications go: the relay, unless it's turned off (`ZOMELLO_PUSH_RELAY=off`, or in Admin).
pub fn relay(db: &Connection) -> Option<String> {
    let set = relay_setting();
    if set.as_deref() == Some("") || db::meta(db, "push_relay_off").as_deref() == Some("1") {
        return None;
    }
    Some(set.unwrap_or_else(|| DEFAULT_RELAY.to_string()))
}

/// `ZOMELLO_PUSH_RELAY`: None when not set, "" when it says off, else the relay's address.
fn relay_setting() -> Option<String> {
    let v = crate::env("ZOMELLO_PUSH_RELAY")?;
    let v = v.trim();
    if v.is_empty() {
        return None;
    }
    Some(if matches!(v.to_lowercase().as_str(), "off" | "0" | "false" | "no") { String::new() } else { v.trim_end_matches('/').to_string() })
}

// ---- What pops up (the same rules as the app's notifications.ts) ----

static LEVELS: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(include_str!("../../src/notifyLevels.json")).expect("notifyLevels.json"));

/// What a push is about.
#[derive(Clone, Copy)]
pub enum About<'a> {
    /// An inbox item of this kind ("assigned", "chat-mention"…), maybe on a board.
    Inbox { kind: &'a str, board: Option<&'a str> },
    /// A new message in a board's chat.
    Chat { board: &'a str },
    /// "Send a test notification": always.
    Test,
}

/// How a kind of news reaches this person: "pop", "quiet" (inbox only) or "off".
fn how<'a>(s: &'a Value, group: &str) -> &'a str {
    let n = &s["notify"];
    if n["mode"] == "advanced" {
        if let Some(v) = n["kinds"][group].as_str() {
            return v;
        }
    }
    let level = n["level"].as_str().filter(|l| LEVELS.get(*l).is_some()).unwrap_or("mine");
    LEVELS[level][group].as_str().unwrap_or("quiet")
}

/// What a board's chat tells this person: "all", "mentions" or "none".
fn chat_choice<'a>(s: &'a Value, board: &str) -> &'a str {
    if let Some(c) = s["notify"]["chats"][board].as_str() {
        return c;
    }
    if how(s, "chat") == "pop" {
        "all"
    } else if how(s, "chatMention") == "pop" {
        "mentions"
    } else {
        "none"
    }
}

fn feature_on(s: &Value, f: &str) -> bool {
    s["features"][f] != Value::Bool(false)
}

fn minutes(t: &Value) -> Option<i64> {
    let (h, m) = t.as_str()?.split_once(':')?;
    Some(h.parse::<i64>().ok()? * 60 + m.parse::<i64>().ok()?)
}

/// Inside the quiet hours (Advanced only)? `t` is the minute of the day where the device is.
fn quiet(s: &Value, t: i64) -> bool {
    let n = &s["notify"];
    let q = &n["quiet"];
    if n["mode"] != "advanced" || q["on"] != true {
        return false;
    }
    let (Some(from), Some(to)) = (minutes(&q["from"]), minutes(&q["to"])) else { return false };
    match from.cmp(&to) {
        std::cmp::Ordering::Equal => false,
        std::cmp::Ordering::Less => t >= from && t < to,
        std::cmp::Ordering::Greater => t >= from || t < to,
    }
}

/// Does this pop up for someone with these settings, at this minute of their day?
pub fn pops(s: &Value, about: About, minute: i64) -> bool {
    let yes = match about {
        About::Test => return true,
        // Notifications turned off altogether (the switch at the top of Settings > Notifications).
        _ if s["reminders"]["enabled"] == false => false,
        About::Inbox { kind, board } => match social::notify_group(kind) {
            None => true, // reports reach the admins
            Some("chatMention") => feature_on(s, "chat") && board.is_none_or(|b| chat_choice(s, b) != "none"),
            Some(group) => how(s, group) == "pop",
        },
        About::Chat { board } => feature_on(s, "chat") && chat_choice(s, board) == "all",
    };
    yes && !quiet(s, minute)
}

// ---- The words ----

/// Something to tell someone, before it's put in their device's words.
pub struct News {
    /// Which line the device words it with: an inbox kind, "chat" (a message) or "test".
    kind: String,
    from: String,
    board: Option<String>,
    card: Option<String>,
    /// The inbox item's text (a comment, a message; the board of an invitation, a team's name), or the message.
    text: String,
    /// The files sent with a chat message, for one with no words.
    files: String,
    /// What a tap opens: "inbox:<id>" or "chat:<board>".
    link: String,
    /// Notifications with the same tag replace each other.
    tag: String,
}

fn fill(template: &str, vars: &[(&str, &str)]) -> String {
    let mut out = template.to_string();
    for (k, v) in vars {
        out = out.replace(&format!("{{{k}}}"), v);
    }
    out
}

fn cut(s: &str, n: usize) -> String {
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if s.chars().count() <= n {
        return s;
    }
    let mut t: String = s.chars().take(n - 1).collect();
    t.push('…');
    t
}

fn line<'a>(lines: &'a Value, key: &str, en: &'a str) -> &'a str {
    lines[key].as_str().filter(|s| !s.is_empty()).unwrap_or(en)
}

fn title(db: &Connection, table: &str, id: &str) -> Option<String> {
    let sql = match table {
        "boards" => "SELECT json_extract(data, '$.title') FROM boards WHERE id = ?",
        _ => "SELECT json_extract(data, '$.title') FROM cards WHERE id = ?",
    };
    db.query_row(sql, [id], |r| r.get::<_, Option<String>>(0)).optional().ok().flatten().flatten()
}

/// Text as the app shows it: `@[user:id]` as the person's name, cards and boards by their titles (only ones this
/// person can see).
fn plain(db: &Connection, user: &str, text: &str, lines: &Value) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(i) = rest.find(['@', '#']) {
        out.push_str(&rest[..i]);
        let tail = &rest[i..];
        let parsed = tail[1..].strip_prefix('[').and_then(|r| {
            let (inside, _) = r.split_once(']')?;
            let (kind, id) = inside.split_once(':')?;
            (!inside.contains('\n') && matches!(kind, "user" | "name" | "card" | "board")).then_some((kind, id, inside.len() + 3))
        });
        let Some((kind, id, len)) = parsed else {
            out.push_str(&tail[..1]);
            rest = &tail[1..];
            continue;
        };
        let untitled = || line(lines, "untitled", "Untitled").to_string();
        out.push_str(&match kind {
            "name" => format!("@{id}"),
            "user" => match db.query_row("SELECT display_name FROM users WHERE id = ?", [id], |r| r.get::<_, String>(0)) {
                Ok(n) => format!("@{n}"),
                Err(_) => line(lines, "someone", "@someone").to_string(),
            },
            "card" if access::sees_card(db, id, user) => format!("#{}", title(db, "cards", id).filter(|t| !t.is_empty()).unwrap_or_else(untitled)),
            "card" => line(lines, "privateCard", "#Private card").to_string(),
            _ if access::of(db, id, user).is_some() => format!("#{}", title(db, "boards", id).filter(|t| !t.is_empty()).unwrap_or_else(untitled)),
            _ => line(lines, "privateBoard", "#Private board").to_string(),
        });
        rest = &tail[len..];
    }
    out.push_str(rest);
    out
}

impl News {
    /// The title and text, in the device's words.
    fn words(&self, db: &Connection, user: &str, lines: &Value) -> (String, String) {
        let template = lines[self.kind.as_str()].as_str().unwrap_or_else(|| line(lines, "news", "New in Zomello"));
        let board = self.board.clone().filter(|t| !t.is_empty()).unwrap_or_else(|| line(lines, "aBoard", "a board").to_string());
        let card = self.card.clone().filter(|t| !t.is_empty()).unwrap_or_else(|| line(lines, "aCard", "a card").to_string());
        let vars = [("from", self.from.as_str()), ("author", &self.from), ("board", &board), ("card", &card), ("title", &self.text), ("team", &self.text)];
        let title = fill(template, &vars);
        let body = match self.kind.as_str() {
            // An invitation or a team says it all in the line.
            "invite" | "team" | "teamBoard" | "test" => String::new(),
            _ => {
                let t = plain(db, user, &self.text, lines);
                if t.trim().is_empty() {
                    self.files.clone()
                } else {
                    t
                }
            }
        };
        (cut(&title, 200), cut(&body, 160))
    }
}

// ---- Locking the message ----

struct Len(usize);
impl hkdf::KeyType for Len {
    fn len(&self) -> usize {
        self.0
    }
}

fn hkdf(salt: &[u8], ikm: &[u8], info: &[u8], len: usize) -> Vec<u8> {
    let prk = hkdf::Salt::new(hkdf::HKDF_SHA256, salt).extract(ikm);
    let mut out = vec![0; len];
    prk.expand(&[info], Len(len)).and_then(|okm| okm.fill(&mut out)).expect("HKDF length");
    out
}

/// A browser's message (RFC 8291, "aes128gcm"), from the shared secret onward.
fn seal_web(ecdh: &[u8], as_public: &[u8], ua_public: &[u8], auth: &[u8], salt: &[u8; 16], plain: &[u8]) -> Vec<u8> {
    let mut key_info = b"WebPush: info\0".to_vec();
    key_info.extend_from_slice(ua_public);
    key_info.extend_from_slice(as_public);
    let ikm = hkdf(auth, ecdh, &key_info, 32);
    let cek = hkdf(salt, &ikm, b"Content-Encoding: aes128gcm\0", 16);
    let nonce = hkdf(salt, &ikm, b"Content-Encoding: nonce\0", 12);
    let mut record = plain.to_vec();
    record.push(2); // the last (and only) record
    let key = aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_128_GCM, &cek).expect("AES key"));
    let nonce = aead::Nonce::try_assume_unique_for_key(&nonce).expect("nonce");
    key.seal_in_place_append_tag(nonce, aead::Aad::empty(), &mut record).expect("AES-GCM");
    let mut out = salt.to_vec();
    out.extend_from_slice(&4096u32.to_be_bytes());
    out.push(as_public.len() as u8);
    out.extend_from_slice(as_public);
    out.extend_from_slice(&record);
    out
}

/// Encrypt a message for a browser, with its keys ({"p256dh", "auth"}).
fn seal_for_browser(keys: &str, plain: &[u8]) -> Option<Vec<u8>> {
    let keys: Value = serde_json::from_str(keys).ok()?;
    let ua_public = net::unb64(keys["p256dh"].as_str()?)?;
    let auth = net::unb64(keys["auth"].as_str()?)?;
    let rng = SystemRandom::new();
    let mine = agreement::EphemeralPrivateKey::generate(&agreement::ECDH_P256, &rng).ok()?;
    let as_public = mine.compute_public_key().ok()?.as_ref().to_vec();
    let mut salt = [0u8; 16];
    rng.fill(&mut salt).ok()?;
    let theirs = agreement::UnparsedPublicKey::new(&agreement::ECDH_P256, &ua_public);
    let ecdh = agreement::agree_ephemeral(mine, &theirs, |s| s.to_vec()).ok()?;
    Some(seal_web(&ecdh, &as_public, &ua_public, &auth, &salt, plain))
}

/// Encrypt a message for a phone with the key it made (AES-256-GCM): base64 of nonce, then the sealed message.
pub fn seal_for_phone(key: &str, plain: &[u8]) -> Option<String> {
    let key = net::unb64(key).filter(|k| k.len() == 32)?;
    let mut nonce = [0u8; 12];
    SystemRandom::new().fill(&mut nonce).ok()?;
    let sealer = aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM, &key).ok()?);
    let mut data = plain.to_vec();
    sealer.seal_in_place_append_tag(aead::Nonce::assume_unique_for_key(nonce), aead::Aad::empty(), &mut data).ok()?;
    let mut out = nonce.to_vec();
    out.extend_from_slice(&data);
    Some(net::b64(&out))
}

/// This server's key for browsers' push services (VAPID, RFC 8292), made the first time.
struct Vapid {
    pkcs8: Vec<u8>,
    public: Vec<u8>,
}

fn vapid(db: &Connection) -> Option<Vapid> {
    let rng = SystemRandom::new();
    let pkcs8 = match db::meta(db, "vapid_key").and_then(|k| net::unb64(&k)) {
        Some(k) => k,
        None => {
            let k = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng).ok()?.as_ref().to_vec();
            db::set_meta(db, "vapid_key", &net::b64(&k));
            k
        }
    };
    let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &pkcs8, &rng).ok()?;
    Some(Vapid { public: pair.public_key().as_ref().to_vec(), pkcs8 })
}

// ---- Sending ----

/// Browsers' push services Zomello sends to (a browser names its own; anything else is refused).
const PUSH_HOSTS: &[&str] = &["fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com", "android.googleapis.com"];

fn browser_address_ok(url: &str) -> bool {
    let Ok(uri) = url.parse::<hyper::Uri>() else { return false };
    uri.scheme_str() == Some("https") && uri.port_u16().is_none() && uri.host().is_some_and(|h| PUSH_HOSTS.iter().any(|p| h == *p || h.ends_with(&format!(".{p}"))))
}

struct Device {
    id: String,
    kind: String,
    token: String,
    secret: String,
    tz: i64,
    lines: Value,
}

fn devices(db: &Connection, user: &str, only: Option<&str>) -> Vec<Device> {
    let Ok(mut st) = db.prepare_cached("SELECT id, kind, token, secret, tz, lines FROM push_devices WHERE user_id = ?1 AND (?2 IS NULL OR id = ?2)") else {
        return vec![];
    };
    st.query_map(params![user, only], |r| {
        Ok(Device {
            id: r.get(0)?,
            kind: r.get(1)?,
            token: r.get(2)?,
            secret: r.get(3)?,
            tz: r.get(4)?,
            lines: serde_json::from_str(&r.get::<_, String>(5)?).unwrap_or_default(),
        })
    })
    .map(|rows| rows.flatten().collect())
    .unwrap_or_default()
}

fn settings(db: &Connection, user: &str) -> Value {
    db.query_row("SELECT json_extract(data, '$.settings') FROM user_docs WHERE user_id = ?", [user], |r| r.get::<_, Option<String>>(0))
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

enum Out {
    Web { id: String, address: String, body: Vec<u8> },
    Phone { id: String, message: Value },
}

/// Push `news` to `user`'s devices that should show it now (or only to the device `only`).
fn push(app: &App, db: &Connection, user: &str, about: About, news: &News, only: Option<&str>) {
    let list = devices(db, user, only);
    if list.is_empty() {
        return;
    }
    let Ok(rt) = tokio::runtime::Handle::try_current() else { return };
    let s = settings(db, user);
    let relay = relay(db);
    let minute = now() / 60;
    let mut out = Vec::new();
    for d in list {
        if !pops(&s, about, (minute + d.tz).rem_euclid(24 * 60)) {
            continue;
        }
        let (title, body) = news.words(db, user, &d.lines);
        let msg = json!({ "t": title, "b": body, "l": news.link, "g": news.tag }).to_string();
        if d.kind == "web" {
            if let Some(body) = seal_for_browser(&d.secret, msg.as_bytes()) {
                out.push(Out::Web { id: d.id, address: d.token, body });
            }
        } else if relay.is_some() {
            if let Some(z) = seal_for_phone(&d.secret, msg.as_bytes()) {
                // What the phone shows if it can't unlock the message.
                let alert = line(&d.lines, "news", "New in Zomello").to_string();
                out.push(Out::Phone { message: json!({ "to": d.kind, "token": d.token, "d": d.id, "z": z, "alert": alert, "tag": news.tag }), id: d.id });
            }
        }
    }
    if out.is_empty() {
        return;
    }
    let browser_key = if out.iter().any(|o| matches!(o, Out::Web { .. })) { vapid(db) } else { None };
    rt.spawn(deliver(app.clone(), out, relay, browser_key));
}

async fn deliver(app: App, out: Vec<Out>, relay: Option<String>, browser_key: Option<Vapid>) {
    let mut gone: Vec<String> = Vec::new();
    let (phones, browsers): (Vec<Out>, Vec<Out>) = out.into_iter().partition(|o| matches!(o, Out::Phone { .. }));
    if let (Some(relay), false) = (relay, phones.is_empty()) {
        let ids: Vec<&String> = phones.iter().filter_map(|o| if let Out::Phone { id, .. } = o { Some(id) } else { None }).collect();
        let messages: Vec<&Value> = phones.iter().filter_map(|o| if let Out::Phone { message, .. } = o { Some(message) } else { None }).collect();
        let body = json!({ "messages": messages }).to_string().into_bytes();
        match net::send(Method::POST, &format!("{relay}/v1/send"), &[("content-type", "application/json".into())], body, net::Reach::Any).await {
            Ok(r) if r.ok() => {
                let v: Value = serde_json::from_slice(&r.body).unwrap_or_default();
                for (i, res) in v["results"].as_array().into_iter().flatten().enumerate() {
                    if res["gone"] == true {
                        if let Some(id) = ids.get(i) {
                            gone.push(id.to_string());
                        }
                    }
                }
            }
            Ok(r) => eprintln!("push relay answered {}: {}", r.status, r.text().chars().take(200).collect::<String>()),
            Err(e) => eprintln!("push relay: {e}"),
        }
    }
    if let Some(key) = &browser_key {
        for o in browsers {
            let Out::Web { id, address, body } = o else { continue };
            match send_to_browser(key, &address, body).await {
                // The browser stopped (unsubscribed, or the address expired).
                Ok(404 | 410) => gone.push(id),
                Ok(s) if !(200..300).contains(&s) => eprintln!("browser push answered {s}"),
                Err(e) => eprintln!("browser push: {e}"),
                _ => {}
            }
        }
    }
    if !gone.is_empty() {
        let db = app.db.lock().unwrap();
        for id in gone {
            db.execute("DELETE FROM push_devices WHERE id = ?", [id]).ok();
        }
    }
}

async fn send_to_browser(key: &Vapid, address: &str, body: Vec<u8>) -> Result<u16, String> {
    let uri: hyper::Uri = address.parse().map_err(|_| "bad address".to_string())?;
    let audience = format!("https://{}", uri.host().unwrap_or_default());
    let contact = crate::env("ZOMELLO_PUBLIC_URL").filter(|u| u.starts_with("https://")).unwrap_or_else(|| "mailto:info@zombeatzmedia.com".into());
    let rng = SystemRandom::new();
    let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &key.pkcs8, &rng).map_err(|_| "browser push key".to_string())?;
    let token = net::jwt(&json!({ "typ": "JWT", "alg": "ES256" }), &json!({ "aud": audience, "exp": now() + 12 * 3600, "sub": contact }), |m| {
        pair.sign(&rng, m).ok().map(|s| s.as_ref().to_vec())
    })
    .ok_or("signing failed")?;
    let headers = [
        ("ttl", "86400".to_string()),
        ("urgency", "high".to_string()),
        ("content-encoding", "aes128gcm".to_string()),
        ("content-type", "application/octet-stream".to_string()),
        ("authorization", format!("vapid t={token}, k={}", net::b64url(&key.public))),
    ];
    Ok(net::send(Method::POST, address, &headers, body, net::Reach::Public).await?.status)
}

fn has_devices(db: &Connection, user: &str) -> bool {
    db.query_row("SELECT 1 FROM push_devices WHERE user_id = ? LIMIT 1", [user], |_| Ok(())).is_ok()
}

/// A new inbox item (social::notify): pushed to the person's devices if it pops up for them.
#[allow(clippy::too_many_arguments)]
pub fn inbox(app: &App, db: &Connection, to: &str, id: i64, kind: &str, board: Option<&str>, card: Option<&str>, from: &str, text: &str) {
    if !has_devices(db, to) {
        return;
    }
    let news = News {
        kind: kind.into(),
        from: from.into(),
        board: board.and_then(|b| title(db, "boards", b)),
        card: card.and_then(|c| title(db, "cards", c)),
        text: text.into(),
        files: String::new(),
        link: format!("inbox:{id}"),
        tag: format!("inbox-{id}"),
    };
    push(app, db, to, About::Inbox { kind, board }, &news, None);
}

/// A new chat message: pushed to the board's readers whose chat tells every message (not the author, and not
/// people just told about it as a mention or a reply).
#[allow(clippy::too_many_arguments)]
pub fn chat(app: &App, db: &Connection, board: &str, readers: &[String], author: &db::User, text: &str, files: &[Value], told: &BTreeSet<String>) {
    let to: Vec<&String> = readers.iter().filter(|u| **u != author.id && !told.contains(*u) && has_devices(db, u) && !social::is_blocked(db, u, &author.id)).collect();
    if to.is_empty() {
        return;
    }
    let news = News {
        kind: "chat".into(),
        from: author.display_name.clone(),
        board: title(db, "boards", board),
        card: None,
        text: text.into(),
        files: files.iter().filter_map(|f| f["name"].as_str()).collect::<Vec<_>>().join(", "),
        link: format!("chat:{board}"),
        tag: format!("chat-{board}"),
    };
    for u in to {
        push(app, db, u, About::Chat { board }, &news, None);
    }
}

// ---- Signing up ----

#[derive(Deserialize)]
pub struct SignUp {
    id: String,
    kind: String,
    token: String,
    secret: Value,
    /// Minutes ahead of UTC where the device is.
    #[serde(default)]
    tz: i64,
    #[serde(default)]
    lines: Map<String, Value>,
}

/// POST /api/me/push: this device wants notifications while Zomello is closed (for as long as this session lasts).
pub async fn sign_up(State(app): State<App>, headers: HeaderMap, Json(req): Json<SignUp>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let session = auth::session_hash(&headers).ok_or_else(|| err(StatusCode::UNAUTHORIZED, "Sign in first."))?;
    let bad = |m: &str| err(StatusCode::BAD_REQUEST, m);
    if !(8..=64).contains(&req.id.len()) || !req.id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
        return Err(bad("That device id doesn't look right."));
    }
    if req.token.is_empty() || req.token.len() > 2048 {
        return Err(bad("That push address doesn't look right."));
    }
    let secret = match req.kind.as_str() {
        "web" => {
            if !browser_address_ok(&req.token) {
                return Err(bad("This browser's push service isn't one Zomello sends to."));
            }
            let p256dh = req.secret["p256dh"].as_str().and_then(net::unb64).filter(|k| k.len() == 65 && k[0] == 4);
            let auth = req.secret["auth"].as_str().and_then(net::unb64).filter(|k| k.len() == 16);
            let (Some(p256dh), Some(auth)) = (p256dh, auth) else { return Err(bad("This browser's push keys don't look right.")) };
            json!({ "p256dh": net::b64url(&p256dh), "auth": net::b64url(&auth) }).to_string()
        }
        "fcm" | "apns" | "apns-dev" => {
            if !req.token.bytes().all(|c| c.is_ascii_alphanumeric() || b"-_:.".contains(&c)) {
                return Err(bad("That push address doesn't look right."));
            }
            let key = req.secret.as_str().and_then(net::unb64).filter(|k| k.len() == 32).ok_or_else(|| bad("That key doesn't look right."))?;
            net::b64(&key)
        }
        _ => return Err(bad("Unknown kind of device.")),
    };
    let lines: Map<String, Value> = req.lines.into_iter().filter(|(k, v)| k.len() <= 32 && v.as_str().is_some_and(|s| s.len() <= 400)).take(60).collect();
    let db = app.db.lock().unwrap();
    if req.kind != "web" && relay(&db).is_none() {
        return Err(err(StatusCode::CONFLICT, "This server doesn't send notifications to phones. Ask whoever runs it."));
    }
    // One device per session, and a device (or push address) belongs to one session.
    db.execute("DELETE FROM push_devices WHERE session_hash = ?1 OR id = ?2 OR token = ?3", params![session, req.id, req.token]).ok();
    db.execute(
        "INSERT INTO push_devices (id, session_hash, user_id, kind, token, secret, tz, lines, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![req.id, session, user.id, req.kind, req.token, secret, req.tz.clamp(-16 * 60, 16 * 60), Value::Object(lines).to_string(), now()],
    )
    .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
    // At most 20 devices a person: the oldest go.
    db.execute(
        "DELETE FROM push_devices WHERE user_id = ?1 AND id NOT IN (SELECT id FROM push_devices WHERE user_id = ?1 ORDER BY created DESC LIMIT 20)",
        [&user.id],
    )
    .ok();
    Ok(Json(json!({ "ok": true })).into_response())
}

/// DELETE /api/me/push: no more notifications on this device while Zomello is closed.
pub async fn sign_off(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    auth::require(&app, &headers)?;
    if let Some(session) = auth::session_hash(&headers) {
        app.db.lock().unwrap().execute("DELETE FROM push_devices WHERE session_hash = ?", [session]).ok();
    }
    Ok(Json(json!({ "ok": true })).into_response())
}

/// GET /api/me/push: what this server can send, and what this device signed up as.
pub async fn status(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    auth::require(&app, &headers)?;
    let session = auth::session_hash(&headers).unwrap_or_default();
    let db = app.db.lock().unwrap();
    let on: Option<String> = db.query_row("SELECT kind FROM push_devices WHERE session_hash = ?", [&session], |r| r.get(0)).optional().ok().flatten();
    Ok(Json(json!({
        "browserKey": vapid(&db).map(|v| net::b64url(&v.public)),
        "phones": relay(&db).is_some(),
        "on": on,
    }))
    .into_response())
}

/// POST /api/me/push/test: a notification to this device right away.
pub async fn test(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let session = auth::session_hash(&headers).unwrap_or_default();
    let db = app.db.lock().unwrap();
    let id: Option<String> = db.query_row("SELECT id FROM push_devices WHERE session_hash = ?", [&session], |r| r.get(0)).optional().ok().flatten();
    let Some(id) = id else { return Err(err(StatusCode::NOT_FOUND, "This device isn't signed up for notifications.")) };
    let news = News { kind: "test".into(), from: user.display_name.clone(), board: None, card: None, text: String::new(), files: String::new(), link: String::new(), tag: "test".into() };
    push(&app, &db, &user.id, About::Test, &news, Some(&id));
    Ok(Json(json!({ "ok": true })).into_response())
}

// ---- Admin ----

/// GET /api/admin/push: phones' notifications through the relay, and how many devices get notifications.
pub async fn admin_info(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let count = |sql: &str| db.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap_or(0);
    Ok(Json(json!({
        "relay": relay(&db),
        "fixed": relay_setting().is_some(),
        "browsers": count("SELECT COUNT(*) FROM push_devices WHERE kind = 'web'"),
        "phones": count("SELECT COUNT(*) FROM push_devices WHERE kind != 'web'"),
    }))
    .into_response())
}

#[derive(Deserialize)]
pub struct AdminPrefs {
    relay: bool,
}

/// POST /api/admin/push: send phones' notifications through the relay (the default), or not.
pub async fn admin_set(State(app): State<App>, headers: HeaderMap, Json(req): Json<AdminPrefs>) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let db = app.db.lock().unwrap();
    db::set_meta(&db, "push_relay_off", if req.relay { "0" } else { "1" });
    if !req.relay {
        db.execute("DELETE FROM push_devices WHERE kind != 'web'", []).ok();
    }
    Ok(Json(json!({ "ok": true })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b(s: &str) -> Vec<u8> {
        net::unb64(s).unwrap()
    }

    /// The worked example in RFC 8291 (Appendix A), from the shared secret on.
    #[test]
    fn browser_messages_match_the_standard() {
        let salt: [u8; 16] = b("DGv6ra1nlYgDCS1FRnbzlw").try_into().unwrap();
        let out = seal_web(
            &b("kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs"),
            &b("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"),
            &b("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
            &b("BTBZMqHH6r4Tts7J_aSIgg"),
            &salt,
            b"When I grow up, I want to be a watermelon",
        );
        let expected = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";
        assert_eq!(net::b64url(&out), expected);
    }

    #[test]
    fn phone_messages_open_with_the_phones_key() {
        let key = [7u8; 32];
        let sealed = net::unb64(&seal_for_phone(&net::b64(&key), b"hello").unwrap()).unwrap();
        let (nonce, data) = sealed.split_at(12);
        let opener = aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM, &key).unwrap());
        let mut data = data.to_vec();
        let plain = opener.open_in_place(aead::Nonce::try_assume_unique_for_key(nonce).unwrap(), aead::Aad::empty(), &mut data).unwrap();
        assert_eq!(plain, b"hello");
        assert!(seal_for_phone("short", b"x").is_none());
    }

    #[test]
    fn pops_like_the_app() {
        let inbox = |kind| About::Inbox { kind, board: Some("b") };
        let s = json!({});
        // What's for you (the default).
        assert!(pops(&s, inbox("assigned"), 600));
        assert!(!pops(&s, inbox("moved"), 600));
        assert!(pops(&s, inbox("chat-mention"), 600));
        assert!(!pops(&s, About::Chat { board: "b" }, 600));
        assert!(pops(&s, inbox("report"), 600));
        // Everything, Only reminders, a chat's own bell, the chat feature off.
        assert!(pops(&json!({ "notify": { "level": "all" } }), About::Chat { board: "b" }, 600));
        assert!(!pops(&json!({ "notify": { "level": "reminders" } }), inbox("assigned"), 600));
        assert!(!pops(&json!({ "notify": { "level": "reminders" } }), inbox("chat-mention"), 600));
        assert!(pops(&json!({ "notify": { "level": "reminders", "chats": { "b": "all" } } }), About::Chat { board: "b" }, 600));
        assert!(!pops(&json!({ "notify": { "level": "all", "chats": { "b": "none" } } }), inbox("chat-mention"), 600));
        assert!(!pops(&json!({ "notify": { "level": "all" }, "features": { "chat": false } }), About::Chat { board: "b" }, 600));
        // Notifications off altogether; a test always.
        assert!(!pops(&json!({ "reminders": { "enabled": false } }), inbox("assigned"), 600));
        assert!(pops(&json!({ "reminders": { "enabled": false } }), About::Test, 600));
        // Advanced: a choice per kind, kept but unused in Basic; quiet hours over midnight.
        let adv = json!({ "notify": { "mode": "advanced", "kinds": { "assigned": "quiet", "changes": "pop" }, "quiet": { "on": true, "from": "22:00", "to": "07:00" } } });
        assert!(!pops(&adv, inbox("assigned"), 600));
        assert!(pops(&adv, inbox("done"), 600));
        assert!(!pops(&adv, inbox("done"), 23 * 60));
        assert!(!pops(&adv, inbox("done"), 6 * 60 + 59));
        assert!(pops(&adv, inbox("done"), 7 * 60));
        let basic = json!({ "notify": { "mode": "basic", "kinds": { "assigned": "off" }, "quiet": { "on": true, "from": "00:00", "to": "23:59" } } });
        assert!(pops(&basic, inbox("assigned"), 600));
    }

    #[test]
    fn words_fill_in_names() {
        let lines = json!({ "assigned": "{from} gave you “{card}”", "invite": "{from} invited you to “{title}”", "aCard": "una scheda" });
        let news = |kind: &str, card: Option<&str>, text: &str| News {
            kind: kind.into(),
            from: "Sam".into(),
            board: None,
            card: card.map(str::to_string),
            text: text.into(),
            files: "photo.jpg".into(),
            link: String::new(),
            tag: String::new(),
        };
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE users (id TEXT, display_name TEXT); INSERT INTO users VALUES ('u1', 'Pat');").unwrap();
        assert_eq!(news("assigned", Some("Paint"), "").words(&db, "x", &lines).0, "Sam gave you “Paint”");
        assert_eq!(news("assigned", None, "").words(&db, "x", &lines).0, "Sam gave you “una scheda”");
        assert_eq!(news("invite", None, "Office").words(&db, "x", &lines), ("Sam invited you to “Office”".into(), String::new()));
        assert_eq!(news("chat", None, "hi @[user:u1] and @[name:Kim], see #[card:zz]").words(&db, "x", &lines).1, "hi @Pat and @Kim, see #Private card");
        assert_eq!(news("chat", None, "").words(&db, "x", &lines), ("New in Zomello".into(), "photo.jpg".into()));
        assert!(browser_address_ok("https://fcm.googleapis.com/fcm/send/abc"));
        assert!(browser_address_ok("https://web.push.apple.com/QGx"));
        assert!(!browser_address_ok("https://evil.example/fcm.googleapis.com"));
        assert!(!browser_address_ok("http://fcm.googleapis.com/x"));
        assert!(!browser_address_ok("https://fcm.googleapis.com:8443/x"));
    }
}
