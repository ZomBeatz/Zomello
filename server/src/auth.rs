//! Accounts and sign-in: Argon2 password hashes, session cookies (stored hashed), first-run setup,
//! sign-in links, and a limit on repeated wrong passwords.
//!
//! - **First run:** the first account is the admin. A new server can be reachable by anyone (a cloud host,
//!   a forwarded port), so making it needs the setup code the server prints when it starts.
//! - **Sign-in links:** an admin adds someone (or resets a forgotten password) and sends them a link that
//!   works once, for a week. They pick their own password, so nobody has to send one around.
//! - **Wrong passwords:** after 5 in a row, that account waits a minute before the next try, then longer
//!   (up to 15 minutes) if it keeps happening. Passwords are checked a few at a time, off the main threads.

use crate::{db, err, now, random_hex, sha256_hex, App, ApiError, ApiResult, Event};
use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::json;
use std::{
    sync::OnceLock,
    time::{Duration, Instant},
};

pub const COOKIE: &str = "zomello_session";
const SESSION_DAYS: i64 = 60;
/// Wrong passwords in a row before that account has to wait.
const FREE_TRIES: u32 = 5;
/// How long a sign-in link works.
const LINK_DAYS: i64 = 7;
const MAX_PASSWORD: usize = 1000;

pub fn hash_password(pw: &str) -> String {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).expect("system random source");
    let salt = SaltString::encode_b64(&b).expect("salt");
    Argon2::default().hash_password(pw.as_bytes(), &salt).expect("argon2").to_string()
}

pub fn verify_password(pw: &str, hash: &str) -> bool {
    PasswordHash::new(hash).is_ok_and(|h| Argon2::default().verify_password(pw.as_bytes(), &h).is_ok())
}

/// Password hashing is slow on purpose (and takes ~19 MB each). Run it a few at a time, off the threads
/// that answer requests, so a flood of sign-in attempts can't stall or exhaust a small server.
async fn slow<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    static GATE: OnceLock<tokio::sync::Semaphore> = OnceLock::new();
    let _turn = GATE.get_or_init(|| tokio::sync::Semaphore::new(4)).acquire().await.expect("never closed");
    tokio::task::spawn_blocking(f).await.expect("password hashing")
}

pub async fn hash_async(pw: &str) -> String {
    let pw = pw.to_string();
    slow(move || hash_password(&pw)).await
}

pub async fn verify_async(pw: &str, hash: &str) -> bool {
    let (pw, hash) = (pw.to_string(), hash.to_string());
    slow(move || verify_password(&pw, &hash)).await
}

/// Compare secrets without the time taken hinting at how much matched.
pub fn same_secret(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// A password good enough for a home server: at least 8 characters.
pub fn check_password_rules(pw: &str) -> Result<(), ApiError> {
    let n = pw.chars().count();
    if n < 8 {
        return Err(err(StatusCode::BAD_REQUEST, "Use a password of at least 8 characters."));
    }
    if n > MAX_PASSWORD {
        return Err(err(StatusCode::BAD_REQUEST, "That password is too long (1000 characters at most)."));
    }
    Ok(())
}

pub fn check_username(u: &str) -> Result<String, ApiError> {
    let u = u.trim().to_lowercase();
    if u.len() < 2 || u.len() > 32 || !u.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)) {
        return Err(err(StatusCode::BAD_REQUEST, "Usernames are 2 to 32 letters, numbers, dots, dashes or underscores."));
    }
    Ok(u)
}

/// The name others see. Cards are assigned by name, and what someone may do with a card can depend on
/// whether it's theirs, so no two people may share one (any letter case). Empty means `fallback`.
pub fn check_display_name(db: &rusqlite::Connection, name: &str, fallback: &str, except: Option<&str>) -> Result<String, ApiError> {
    let name = name.trim();
    let name = if name.is_empty() { fallback.trim() } else { name };
    if name.is_empty() || name.chars().count() > 60 {
        return Err(err(StatusCode::BAD_REQUEST, "Use a name of 1 to 60 characters."));
    }
    let taken = db::all_users(db)
        .unwrap_or_default()
        .iter()
        .any(|u| Some(u.id.as_str()) != except && u.display_name.trim().to_lowercase() == name.to_lowercase());
    if taken {
        return Err(err(StatusCode::CONFLICT, "Someone here already has that name. Try adding a last name or initial."));
    }
    Ok(name.to_string())
}

pub fn username_free(db: &rusqlite::Connection, username: &str) -> Result<(), ApiError> {
    if db::user_by_name(db, username).ok().flatten().is_some() {
        return Err(err(StatusCode::CONFLICT, "That username is taken. Try another."));
    }
    Ok(())
}

pub fn token_from(headers: &HeaderMap) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|kv| kv.trim().strip_prefix(&format!("{COOKIE}=")).map(str::to_string))
}

/// This request's session, as stored (hashed).
pub fn session_hash(headers: &HeaderMap) -> Option<String> {
    token_from(headers).map(|t| sha256_hex(&t))
}

/// The signed-in user for a request, if any (refreshing the session's "last seen").
pub fn current_user(app: &App, headers: &HeaderMap) -> Option<db::User> {
    let h = session_hash(headers)?;
    let db = app.db.lock().unwrap();
    let (user_id, last_seen): (String, i64) = db
        .query_row("SELECT user_id, last_seen FROM sessions WHERE token_hash = ?", [&h], |r| Ok((r.get(0)?, r.get(1)?)))
        .ok()?;
    let t = now();
    if t - last_seen > SESSION_DAYS * 86_400 {
        let _ = db.execute("DELETE FROM sessions WHERE token_hash = ?", [&h]);
        return None;
    }
    if t - last_seen > 300 {
        let _ = db.execute("UPDATE sessions SET last_seen = ? WHERE token_hash = ?", params![t, h]);
    }
    let user = db::user_by_id(&db, &user_id).ok()??;
    (!user.disabled).then_some(user)
}

/// For handlers: the signed-in user, or a 401.
pub fn require(app: &App, headers: &HeaderMap) -> Result<db::User, ApiError> {
    current_user(app, headers).ok_or_else(|| err(StatusCode::UNAUTHORIZED, "Please sign in."))
}

pub fn require_admin(app: &App, headers: &HeaderMap) -> Result<db::User, ApiError> {
    let u = require(app, headers)?;
    if !u.is_admin {
        return Err(err(StatusCode::FORBIDDEN, "Only admins can do that."));
    }
    Ok(u)
}

fn new_session(app: &App, user_id: &str, headers: &HeaderMap) -> String {
    let token = random_hex(32);
    let agent = headers.get(header::USER_AGENT).and_then(|v| v.to_str().ok()).unwrap_or("").chars().take(200).collect::<String>();
    let db = app.db.lock().unwrap();
    let _ = db.execute(
        "INSERT INTO sessions (token_hash, user_id, created, last_seen, agent) VALUES (?, ?, ?, ?, ?)",
        params![sha256_hex(&token), user_id, now(), now(), agent],
    );
    let _ = db.execute("UPDATE users SET last_login = ? WHERE id = ?", params![now(), user_id]);
    token
}

fn cookie(app: &App, headers: &HeaderMap, token: &str, max_age: i64) -> String {
    let https = app.config.tls || headers.get("x-forwarded-proto").and_then(|v| v.to_str().ok()) == Some("https");
    format!(
        "{COOKIE}={token}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax{}",
        if https { "; Secure" } else { "" }
    )
}

/// Signed in: a new session, and its cookie.
fn signed_in(app: &App, user_id: &str, headers: &HeaderMap) -> Response {
    let token = new_session(app, user_id, headers);
    ([(header::SET_COOKIE, cookie(app, headers, &token, SESSION_DAYS * 86_400))], "ok").into_response()
}

/// End someone's live connections, except the session `keep` (the device making the change).
pub fn sign_out_devices(app: &App, user_id: &str, keep: Option<&str>) {
    app.send(Event { users: vec![user_id.to_string()], kind: "signout", from: String::new(), json: json!({ "keep": keep }).to_string() });
}

// ---- Wrong passwords ----

/// How long an account waits after `fails` wrong passwords in a row: nothing for the first few, then a
/// minute, doubling every 5 more, at most 15 minutes.
fn pause_for(fails: u32) -> Duration {
    if fails < FREE_TRIES {
        return Duration::ZERO;
    }
    Duration::from_secs((60u64 << ((fails - FREE_TRIES) / FREE_TRIES).min(4)).min(15 * 60))
}

/// Before checking a password for this account: refused while it's waiting. The try is counted now (and
/// forgotten if the password is right), so many tries sent at once can't all slip through.
fn begin_try(app: &App, user_id: &str) -> Result<(), ApiError> {
    let mut fails = app.fails.lock().unwrap();
    fails.retain(|_, (_, t)| t.elapsed() < Duration::from_secs(86_400));
    let e = fails.entry(user_id.to_string()).or_insert((0, Instant::now()));
    let wait = pause_for(e.0).saturating_sub(e.1.elapsed());
    if !wait.is_zero() {
        let mins = wait.as_secs().div_ceil(60);
        return Err(err(
            StatusCode::TOO_MANY_REQUESTS,
            &if mins <= 1 { "Too many wrong passwords. Wait a minute and try again.".to_string() } else { format!("Too many wrong passwords. Wait {mins} minutes and try again.") },
        ));
    }
    e.0 += 1;
    e.1 = Instant::now();
    Ok(())
}

fn right_password(app: &App, user_id: &str) {
    app.fails.lock().unwrap().remove(user_id);
}

/// A made-up hash to check against when there's no such account, so the answer takes as long either way.
fn dummy_hash() -> &'static str {
    static DUMMY: OnceLock<String> = OnceLock::new();
    DUMMY.get_or_init(|| hash_password("not-a-real-password"))
}

// ---- Routes ----

pub async fn session(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    let setup_needed = db::user_count(&app.db.lock().unwrap()).unwrap_or(0) == 0;
    let user = current_user(&app, &headers);
    let body = Json(json!({
        "user": user,
        "setupNeeded": setup_needed,
        "setupCode": setup_needed && app.setup_code.is_some(),
        "selfCert": app.config.self_cert,
        "version": env!("CARGO_PKG_VERSION"),
        // Big photos are made smaller before they're sent, unless an admin turned that off.
        "shrinkPhotos": crate::storage::shrink_photos(&app.db.lock().unwrap()),
    }));
    // Someone who keeps using Zomello stays signed in: the cookie's 60 days start again.
    match token_from(&headers).filter(|_| user.is_some()) {
        Some(token) => Ok(([(header::SET_COOKIE, cookie(&app, &headers, &token, SESSION_DAYS * 86_400))], body).into_response()),
        None => Ok(body.into_response()),
    }
}

/// The code for the first account: 8 letters and digits that are hard to mix up, like "K7QF-2M9X".
pub fn new_setup_code() -> String {
    const ABC: &[u8] = b"23456789ABCDEFGHJKMNPQRSTUVWXYZ";
    let mut b = [0u8; 8];
    getrandom::fill(&mut b).expect("system random source");
    let s: String = b.iter().map(|x| ABC[*x as usize % ABC.len()] as char).collect();
    format!("{}-{}", &s[..4], &s[4..])
}

fn tidy_code(c: &str) -> String {
    c.chars().filter(|c| c.is_ascii_alphanumeric()).map(|c| c.to_ascii_uppercase()).collect()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupReq {
    username: String,
    display_name: String,
    password: String,
    #[serde(default)]
    code: String,
}

/// First run only: create the first account, an admin, and sign it in.
pub async fn setup(State(app): State<App>, headers: HeaderMap, Json(req): Json<SetupReq>) -> ApiResult {
    if db::user_count(&app.db.lock().unwrap()).unwrap_or(1) > 0 {
        return Err(err(StatusCode::CONFLICT, "Zomello is already set up. Sign in instead."));
    }
    if let Some(code) = &app.setup_code {
        if !same_secret(&tidy_code(code), &tidy_code(&req.code)) {
            return Err(err(StatusCode::FORBIDDEN, "That setup code isn't right. It's in the server's window or log, on the line that starts \"First run\"."));
        }
    }
    let username = check_username(&req.username)?;
    check_password_rules(&req.password)?;
    let hash = hash_async(&req.password).await;
    let id = random_hex(12);
    {
        let db = app.db.lock().unwrap();
        if db::user_count(&db).unwrap_or(1) > 0 {
            return Err(err(StatusCode::CONFLICT, "Zomello is already set up. Sign in instead."));
        }
        let name = check_display_name(&db, &req.display_name, &username, None)?;
        db.execute(
            "INSERT INTO users (id, username, display_name, pass_hash, is_admin, created) VALUES (?, ?, ?, ?, 1, ?)",
            params![id, username, name, hash, now()],
        )
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
    }
    Ok(signed_in(&app, &id, &headers))
}

#[derive(Deserialize)]
pub struct LoginReq {
    username: String,
    password: String,
    /// With two-step sign-in on: the code from the authenticator app, or a backup code.
    #[serde(default)]
    code: Option<String>,
}

/// Your own password again, before a change to how you sign in. Counted like a sign-in try.
pub async fn confirm_password(app: &App, user_id: &str, password: &str) -> Result<(), ApiError> {
    let hash: String = app
        .db
        .lock()
        .unwrap()
        .query_row("SELECT pass_hash FROM users WHERE id = ?", [user_id], |r| r.get(0))
        .map_err(|_| err(StatusCode::NOT_FOUND, "No such user"))?;
    begin_try(app, user_id)?;
    if !verify_async(password, &hash).await {
        return Err(err(StatusCode::FORBIDDEN, "Your password isn't right."));
    }
    right_password(app, user_id);
    Ok(())
}

pub async fn login(State(app): State<App>, headers: HeaderMap, Json(req): Json<LoginReq>) -> ApiResult {
    const NO_MATCH: &str = "That username and password don't match.";
    if req.password.chars().count() > MAX_PASSWORD {
        return Err(err(StatusCode::UNAUTHORIZED, NO_MATCH));
    }
    let found = db::user_by_name(&app.db.lock().unwrap(), req.username.trim()).ok().flatten();
    let Some((user, hash)) = found else {
        // No such account: take as long as a real check would.
        let _ = verify_async(&req.password, dummy_hash()).await;
        return Err(err(StatusCode::UNAUTHORIZED, NO_MATCH));
    };
    if hash.is_empty() {
        return Err(err(StatusCode::UNAUTHORIZED, "This account doesn't have a password yet. Open the sign-in link you were sent, or ask an admin for a new one."));
    }
    begin_try(&app, &user.id)?;
    if !verify_async(&req.password, &hash).await {
        return Err(err(StatusCode::UNAUTHORIZED, NO_MATCH));
    }
    if user.disabled {
        right_password(&app, &user.id);
        return Err(err(StatusCode::FORBIDDEN, "This account is turned off. Ask an admin of this server to turn it back on."));
    }
    // Two-step sign-in: the password was right, now the code. A wrong code still counts as a wrong try.
    if crate::totp::needed(&app.db.lock().unwrap(), &user.id) {
        let code = req.code.as_deref().map(str::trim).unwrap_or("");
        if code.is_empty() {
            app.fails.lock().unwrap().entry(user.id.clone()).and_modify(|e| e.0 = e.0.saturating_sub(1));
            return Ok((StatusCode::UNAUTHORIZED, Json(json!({ "error": "Type the code from your authenticator app.", "needCode": true }))).into_response());
        }
        if !crate::totp::accept(&app.db.lock().unwrap(), &user.id, code) {
            return Ok((StatusCode::UNAUTHORIZED, Json(json!({ "error": "That code isn't right. Type the code your app shows now, or one of your backup codes.", "needCode": true }))).into_response());
        }
    }
    right_password(&app, &user.id);
    Ok(signed_in(&app, &user.id, &headers))
}

pub async fn logout(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    if let Some(h) = session_hash(&headers) {
        let _ = app.db.lock().unwrap().execute("DELETE FROM sessions WHERE token_hash = ?", [h]);
    }
    Ok(([(header::SET_COOKIE, cookie(&app, &headers, "", 0))], "ok").into_response())
}

#[derive(Deserialize)]
pub struct PasswordReq {
    current: String,
    next: String,
}

/// Change your own password. Signs out your other devices.
pub async fn change_password(State(app): State<App>, headers: HeaderMap, Json(req): Json<PasswordReq>) -> ApiResult {
    let user = require(&app, &headers)?;
    check_password_rules(&req.next)?;
    let hash: String = app
        .db
        .lock()
        .unwrap()
        .query_row("SELECT pass_hash FROM users WHERE id = ?", [&user.id], |r| r.get(0))
        .map_err(|_| err(StatusCode::NOT_FOUND, "No such user"))?;
    // Someone at an unlocked device can't guess the password over and over either.
    begin_try(&app, &user.id)?;
    if !verify_async(&req.current, &hash).await {
        return Err(err(StatusCode::FORBIDDEN, "Your current password isn't right."));
    }
    right_password(&app, &user.id);
    let next = hash_async(&req.next).await;
    let keep = session_hash(&headers);
    {
        let db = app.db.lock().unwrap();
        db.execute("UPDATE users SET pass_hash = ? WHERE id = ?", params![next, user.id]).map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
        db.execute("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?", params![user.id, keep.as_deref().unwrap_or("")]).ok();
    }
    sign_out_devices(&app, &user.id, keep.as_deref());
    Ok("ok".into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileReq {
    display_name: Option<String>,
    /// A color for your round initials ("#rrggbb"), or "" for the usual one.
    color: Option<String>,
    /// A line about yourself.
    about: Option<String>,
    /// Your picture: one of your own uploads, or "" for none.
    avatar: Option<String>,
}

/// Your profile: the name others see (and tasks are assigned to), a picture, a color and a line about you.
/// Only what's sent changes.
pub async fn update_profile(State(app): State<App>, headers: HeaderMap, Json(req): Json<ProfileReq>) -> ApiResult {
    let user = require(&app, &headers)?;
    // A name that won't do stops everything else.
    let name = match &req.display_name {
        Some(n) => Some(check_display_name(&app.db.lock().unwrap(), n, "", Some(&user.id))?),
        None => None,
    };
    let mut old_avatar: Option<String> = None;
    {
        let db = app.db.lock().unwrap();
        if let Some(c) = &req.color {
            let ok = c.is_empty() || (c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit()));
            if !ok {
                return Err(err(StatusCode::BAD_REQUEST, "That isn't a color."));
            }
            db.execute("UPDATE users SET color = ? WHERE id = ?", params![Some(c.to_lowercase()).filter(|c| !c.is_empty()), user.id]).ok();
        }
        if let Some(a) = &req.about {
            let line: String = a.split_whitespace().collect::<Vec<_>>().join(" ");
            if line.chars().count() > 160 {
                return Err(err(StatusCode::BAD_REQUEST, "Keep it to 160 letters."));
            }
            let line = crate::social::filter(&db, &line);
            db.execute("UPDATE users SET about = ? WHERE id = ?", params![Some(line).filter(|l| !l.is_empty()), user.id]).ok();
        }
        if let Some(a) = &req.avatar {
            if !a.is_empty() {
                let picture = [".png", ".jpg", ".jpeg", ".webp", ".gif"].iter().any(|x| a.to_lowercase().ends_with(x));
                let theirs = db.query_row("SELECT 1 FROM attachments WHERE rel = ? AND uploader = ?", params![a, user.id], |_| Ok(())).is_ok();
                if !picture || !theirs {
                    return Err(err(StatusCode::BAD_REQUEST, "Pick a picture (PNG, JPEG, WebP or GIF) you uploaded."));
                }
            }
            old_avatar = db.query_row("SELECT avatar FROM users WHERE id = ?", [&user.id], |r| r.get::<_, Option<String>>(0)).ok().flatten().filter(|o| o != a);
            db.execute("UPDATE users SET avatar = ? WHERE id = ?", params![Some(a).filter(|a| !a.is_empty()), user.id]).ok();
        }
    }
    // The old picture isn't needed any more.
    if let Some(old) = old_avatar {
        crate::files::remove_upload(&app, &old).await;
    }
    if let Some(name) = name.filter(|n| *n != user.display_name) {
        crate::sync::rename_person(&app, &user.id, &user.display_name, &name)?;
    }
    people_changed(&app);
    Ok(Json(db::profile(&app.db.lock().unwrap(), &user.id)).into_response())
}

/// Someone joined, left, or changed their name, picture, color or line: everyone's list of people updates.
pub fn people_changed(app: &App) {
    let everyone: Vec<String> = {
        let db = app.db.lock().unwrap();
        db.prepare("SELECT id FROM users WHERE disabled = 0").and_then(|mut st| st.query_map([], |r| r.get(0))?.collect()).unwrap_or_default()
    };
    app.send(Event { users: everyone, kind: "people", from: String::new(), json: "{}".into() });
}

// ---- Where you're signed in ----

/// A short, stable name for a session that doesn't give away its secret.
fn session_id(token_hash: &str) -> String {
    sha256_hex(token_hash)[..12].to_string()
}

/// GET /api/me/sessions: the devices you're signed in on, most recent first.
pub async fn my_sessions(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    let user = require(&app, &headers)?;
    let mine = session_hash(&headers).unwrap_or_default();
    let db = app.db.lock().unwrap();
    let mut st = db.prepare("SELECT token_hash, created, last_seen, agent FROM sessions WHERE user_id = ? ORDER BY last_seen DESC").unwrap();
    let out: Vec<serde_json::Value> = st
        .query_map([&user.id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, Option<String>>(3)?)))
        .unwrap()
        .flatten()
        .map(|(h, created, seen, agent)| json!({ "id": session_id(&h), "created": created, "lastSeen": seen, "agent": agent, "current": h == mine }))
        .collect();
    Ok(Json(out).into_response())
}

/// POST /api/me/sessions/others: sign out everywhere but here.
pub async fn sign_out_others(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    let user = require(&app, &headers)?;
    let keep = session_hash(&headers);
    let n = app
        .db
        .lock()
        .unwrap()
        .execute("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?", params![user.id, keep.as_deref().unwrap_or("")])
        .unwrap_or(0);
    sign_out_devices(&app, &user.id, keep.as_deref());
    Ok(Json(json!({ "signedOut": n })).into_response())
}

/// DELETE /api/me/sessions/{id}: sign out one device.
pub async fn sign_out_one(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>) -> ApiResult {
    let user = require(&app, &headers)?;
    let keep = session_hash(&headers);
    {
        let db = app.db.lock().unwrap();
        let mut st = db.prepare("SELECT token_hash FROM sessions WHERE user_id = ?").unwrap();
        let hashes: Vec<String> = st.query_map([&user.id], |r| r.get(0)).unwrap().flatten().collect();
        let Some(h) = hashes.into_iter().find(|h| session_id(h) == id) else { return Err(err(StatusCode::NOT_FOUND, "That device is already signed out.")) };
        db.execute("DELETE FROM sessions WHERE token_hash = ?", [&h]).ok();
    }
    // Its live connection closes; this one (and any other still signed in) reconnects on its own.
    sign_out_devices(&app, &user.id, keep.as_deref());
    Ok("ok".into_response())
}

// ---- Sign-in links: an admin adds someone or resets a password, and the person picks their own ----

/// A new sign-in link for `user_id` (any older one stops working). Returns its path and when it ends (ms).
pub fn make_account_link(db: &rusqlite::Connection, user_id: &str) -> serde_json::Value {
    let token = random_hex(16);
    let until = now() + LINK_DAYS * 86_400;
    db.execute("DELETE FROM account_links WHERE user_id = ?", [user_id]).ok();
    db.execute("INSERT INTO account_links (token_hash, user_id, expires, created) VALUES (?, ?, ?, ?)", params![sha256_hex(&token), user_id, until, now()]).ok();
    json!({ "path": format!("/#/account/{token}"), "until": until * 1000 })
}

/// The account a live link is for.
fn account_link(db: &rusqlite::Connection, token: &str) -> Option<db::User> {
    let user_id: String = db
        .query_row("SELECT user_id FROM account_links WHERE token_hash = ? AND expires > ?", params![sha256_hex(token), now()], |r| r.get(0))
        .optional()
        .ok()??;
    db::user_by_id(db, &user_id).ok()?
}

const LINK_GONE: &str = "That sign-in link doesn't work any more (it works once, for a week). Ask an admin of this server for a new one.";

/// GET /api/account-link/{token}: who it's for, so the page can greet them.
pub async fn account_link_info(State(app): State<App>, Path(token): Path<String>) -> ApiResult {
    let db = app.db.lock().unwrap();
    let user = account_link(&db, &token).ok_or_else(|| err(StatusCode::NOT_FOUND, LINK_GONE))?;
    let has_password = db.query_row("SELECT pass_hash != '' FROM users WHERE id = ?", [&user.id], |r| r.get::<_, bool>(0)).unwrap_or(false);
    Ok(Json(json!({ "displayName": user.display_name, "username": user.username, "new": !has_password && user.last_login.is_none() })).into_response())
}

#[derive(Deserialize)]
pub struct AccountLinkReq {
    password: String,
}

/// POST /api/account-link/{token}: set your password, and you're signed in (signed out everywhere else).
pub async fn use_account_link(State(app): State<App>, headers: HeaderMap, Path(token): Path<String>, Json(req): Json<AccountLinkReq>) -> ApiResult {
    if account_link(&app.db.lock().unwrap(), &token).is_none() {
        return Err(err(StatusCode::NOT_FOUND, LINK_GONE));
    }
    check_password_rules(&req.password)?;
    let hash = hash_async(&req.password).await;
    let user = {
        let db = app.db.lock().unwrap();
        // Checked again: the link may have been used or replaced while the password was hashed.
        let user = account_link(&db, &token).ok_or_else(|| err(StatusCode::NOT_FOUND, LINK_GONE))?;
        if user.disabled {
            return Err(err(StatusCode::FORBIDDEN, "This account is turned off. Ask an admin of this server to turn it back on."));
        }
        db.execute("UPDATE users SET pass_hash = ? WHERE id = ?", params![hash, user.id]).map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
        db.execute("DELETE FROM account_links WHERE user_id = ?", [&user.id]).ok();
        db.execute("DELETE FROM sessions WHERE user_id = ?", [&user.id]).ok();
        user
    };
    right_password(&app, &user.id);
    sign_out_devices(&app, &user.id, None);
    Ok(signed_in(&app, &user.id, &headers))
}

// ---- Join links: an admin shares a link, and people make their own account with it ----

/// The live join link: its secret, and how many more people may use it.
fn join_link(db: &rusqlite::Connection) -> Option<(String, i64, i64)> {
    let v: serde_json::Value = serde_json::from_str(&db::meta(db, "join")?).ok()?;
    let (token, left, until) = (v["token"].as_str()?.to_string(), v["left"].as_i64()?, v["until"].as_i64()?);
    (left > 0 && until > now()).then_some((token, left, until))
}

fn save_join(db: &rusqlite::Connection, token: &str, left: i64, until: i64) {
    db::set_meta(db, "join", &json!({ "token": token, "left": left, "until": until }).to_string());
}

/// GET /api/admin/join
pub async fn get_join(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    require_admin(&app, &headers)?;
    let link = join_link(&app.db.lock().unwrap());
    Ok(Json(link.map(|(t, left, until)| json!({ "path": format!("/#/join/{t}"), "left": left, "until": until * 1000 }))).into_response())
}

#[derive(Deserialize)]
pub struct JoinLinkReq {
    /// How many people may use it, and for how many days. 0 people turns it off.
    people: i64,
    days: i64,
}

/// POST /api/admin/join: a new link (the old one stops working).
pub async fn set_join(State(app): State<App>, headers: HeaderMap, Json(req): Json<JoinLinkReq>) -> ApiResult {
    require_admin(&app, &headers)?;
    save_join(&app.db.lock().unwrap(), &random_hex(16), req.people.clamp(0, 500), now() + req.days.clamp(1, 90) * 86_400);
    get_join(State(app), headers).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinReq {
    token: String,
    username: String,
    display_name: String,
    password: String,
}

/// POST /api/join: make your own account (never an admin) and sign in.
pub async fn join(State(app): State<App>, headers: HeaderMap, Json(req): Json<JoinReq>) -> ApiResult {
    let gone = || err(StatusCode::FORBIDDEN, "That join link doesn't work any more. Ask for a new one.");
    let live = |db: &rusqlite::Connection| join_link(db).filter(|(t, ..)| same_secret(t, &req.token));
    // Checked before the slow password hash, so a wrong link costs the server nothing.
    if live(&app.db.lock().unwrap()).is_none() {
        return Err(gone());
    }
    let username = check_username(&req.username)?;
    check_password_rules(&req.password)?;
    {
        // Said before the slow part, so a taken name is quick to fix.
        let db = app.db.lock().unwrap();
        username_free(&db, &username)?;
        check_display_name(&db, &req.display_name, &username, None)?;
    }
    let hash = hash_async(&req.password).await;
    let id = random_hex(12);
    {
        let db = app.db.lock().unwrap();
        let (token, left, until) = live(&db).ok_or_else(gone)?;
        username_free(&db, &username)?;
        let name = check_display_name(&db, &req.display_name, &username, None)?;
        db.execute("INSERT INTO users (id, username, display_name, pass_hash, is_admin, created) VALUES (?, ?, ?, ?, 0, ?)", params![id, username, name, hash, now()])
            .map_err(|_| err(StatusCode::CONFLICT, "That name or username is taken. Try another."))?;
        save_join(&db, &token, left - 1, until);
    }
    people_changed(&app);
    Ok(signed_in(&app, &id, &headers))
}
