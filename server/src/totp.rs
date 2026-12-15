//! Two-step sign-in: six-digit codes from an authenticator app (TOTP, RFC 6238: HMAC-SHA1, 30-second steps),
//! and one-time backup codes for when the phone isn't at hand.
//!
//! Columns on `users`: `totp_secret` (base32; set only once a code from the app was right), `totp_pending`
//! (a secret being set up), `totp_backup` (JSON list of SHA-256 hashes of the unused backup codes) and
//! `totp_step` (the last step used, so the same code can't be used twice).

use crate::{auth, err, now, ApiResult, App};
use axum::{extract::State, http::HeaderMap, http::StatusCode, response::IntoResponse, Json};
use ring::{hmac, rand::SecureRandom};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};

const ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP: i64 = 30;
const BACKUP_CODES: usize = 8;

pub fn base32(bytes: &[u8]) -> String {
    let mut out = String::new();
    let (mut buf, mut bits) = (0u32, 0u32);
    for &b in bytes {
        buf = (buf << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            out.push(ALPHABET[((buf >> (bits - 5)) & 31) as usize] as char);
            bits -= 5;
        }
    }
    if bits > 0 {
        out.push(ALPHABET[((buf << (5 - bits)) & 31) as usize] as char);
    }
    out
}

pub fn unbase32(s: &str) -> Option<Vec<u8>> {
    let mut out = vec![];
    let (mut buf, mut bits) = (0u32, 0u32);
    for c in s
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '=' && *c != '-')
    {
        let v = ALPHABET
            .iter()
            .position(|&a| a as char == c.to_ascii_uppercase())? as u32;
        buf = (buf << 5) | v;
        bits += 5;
        if bits >= 8 {
            out.push(((buf >> (bits - 8)) & 0xff) as u8);
            bits -= 8;
        }
    }
    Some(out)
}

/// The six-digit code for one 30-second step (RFC 4226 / 6238).
pub fn code_at(secret: &[u8], step: i64) -> String {
    let key = hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, secret);
    let tag = hmac::sign(&key, &(step as u64).to_be_bytes());
    let h = tag.as_ref();
    let o = (h[h.len() - 1] & 0x0f) as usize;
    let n = (u32::from(h[o] & 0x7f) << 24)
        | (u32::from(h[o + 1]) << 16)
        | (u32::from(h[o + 2]) << 8)
        | u32::from(h[o + 3]);
    format!("{:06}", n % 1_000_000)
}

/// The step a typed code belongs to: this one, or one either side (clocks drift), but never one already used.
pub fn check(secret_b32: &str, typed: &str, at: i64, last_used: i64) -> Option<i64> {
    let secret = unbase32(secret_b32)?;
    let typed: String = typed.chars().filter(char::is_ascii_digit).collect();
    if typed.len() != 6 {
        return None;
    }
    let now_step = at.div_euclid(STEP);
    (now_step - 1..=now_step + 1)
        .filter(|s| *s > last_used)
        .find(|s| auth::same_secret(&code_at(&secret, *s), &typed))
}

fn random_bytes(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    ring::rand::SystemRandom::new()
        .fill(&mut b)
        .expect("random");
    b
}

fn hash_backup(code: &str) -> String {
    let clean: String = code
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_ascii_lowercase();
    hex(&Sha256::digest(clean.as_bytes()))
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Ten letters and digits, shown as two groups of five ("k7qf2-m9xd4").
fn new_backup_code() -> String {
    const CHARS: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";
    let raw: String = random_bytes(10)
        .iter()
        .map(|b| CHARS[*b as usize % CHARS.len()] as char)
        .collect();
    format!("{}-{}", &raw[..5], &raw[5..])
}

pub struct TwoStep {
    pub secret: String,
    pub backup: Vec<String>,
    pub step: i64,
}

pub fn of(db: &Connection, user: &str) -> Option<TwoStep> {
    db.query_row(
        "SELECT totp_secret, totp_backup, totp_step FROM users WHERE id = ?",
        [user],
        |r| {
            Ok((
                r.get::<_, Option<String>>(0)?,
                r.get::<_, Option<String>>(1)?,
                r.get::<_, Option<i64>>(2)?,
            ))
        },
    )
    .optional()
    .ok()
    .flatten()
    .and_then(|(s, b, step)| {
        let secret = s.filter(|s| !s.is_empty())?;
        Some(TwoStep {
            secret,
            backup: b
                .and_then(|b| serde_json::from_str(&b).ok())
                .unwrap_or_default(),
            step: step.unwrap_or(0),
        })
    })
}

/// A code from the app, or an unused backup code (which is then used up). True: it's right.
pub fn accept(db: &Connection, user: &str, typed: &str) -> bool {
    let Some(t) = of(db, user) else { return false };
    if let Some(step) = check(&t.secret, typed, now(), t.step) {
        db.execute(
            "UPDATE users SET totp_step = ? WHERE id = ?",
            params![step, user],
        )
        .ok();
        return true;
    }
    let h = hash_backup(typed);
    if typed.chars().filter(|c| c.is_ascii_alphanumeric()).count() == 10
        && t.backup.iter().any(|b| auth::same_secret(b, &h))
    {
        let left: Vec<&String> = t.backup.iter().filter(|b| **b != h).collect();
        db.execute(
            "UPDATE users SET totp_backup = ? WHERE id = ?",
            params![json!(left).to_string(), user],
        )
        .ok();
        return true;
    }
    false
}

/// Turn it off (an admin, or `zomello-server turn-off-2fa`).
pub fn turn_off(db: &Connection, user: &str) {
    db.execute("UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_backup = NULL, totp_step = NULL WHERE id = ?", [user]).ok();
}

fn issuer() -> String {
    std::env::var("ZOMELLO_NAME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "Zomello".into())
}

// ---- Routes ----

/// GET /api/me/2fa: on or off, and how many backup codes are left.
pub async fn status(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let t = of(&app.db.lock().unwrap(), &user.id);
    Ok(
        Json(json!({ "on": t.is_some(), "backupLeft": t.map(|t| t.backup.len()).unwrap_or(0) }))
            .into_response(),
    )
}

#[derive(Deserialize)]
pub struct PasswordOnly {
    password: String,
}

/// POST /api/me/2fa/start {password}: a new secret to scan. It only counts once a code from it is right.
pub async fn start(
    State(app): State<App>,
    headers: HeaderMap,
    Json(req): Json<PasswordOnly>,
) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    auth::confirm_password(&app, &user.id, &req.password).await?;
    let secret = base32(&random_bytes(20));
    app.db
        .lock()
        .unwrap()
        .execute(
            "UPDATE users SET totp_pending = ? WHERE id = ?",
            params![secret, user.id],
        )
        .ok();
    let label = format!("{}:{}", issuer(), user.username);
    let enc = |s: &str| {
        s.bytes()
            .map(|b| {
                if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
                    (b as char).to_string()
                } else {
                    format!("%{b:02X}")
                }
            })
            .collect::<String>()
    };
    let uri = format!(
        "otpauth://totp/{}?secret={secret}&issuer={}&algorithm=SHA1&digits=6&period=30",
        enc(&label),
        enc(&issuer())
    );
    Ok(Json(json!({ "secret": secret, "uri": uri })).into_response())
}

#[derive(Deserialize)]
pub struct CodeOnly {
    code: String,
}

/// POST /api/me/2fa/confirm {code}: the app's code is right, so it's on. Answers the backup codes, shown once.
pub async fn confirm(
    State(app): State<App>,
    headers: HeaderMap,
    Json(req): Json<CodeOnly>,
) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let pending: Option<String> = db
        .query_row(
            "SELECT totp_pending FROM users WHERE id = ?",
            [&user.id],
            |r| r.get(0),
        )
        .ok()
        .flatten();
    let Some(secret) = pending.filter(|s| !s.is_empty()) else {
        return Err(err(
            StatusCode::BAD_REQUEST,
            "Start again: turn on two-step sign-in and scan the new code.",
        ));
    };
    let Some(step) = check(&secret, &req.code, now(), 0) else {
        return Err(err(StatusCode::BAD_REQUEST, "That code isn't right. Check the time on your phone, and type the code the app shows now."));
    };
    let codes: Vec<String> = (0..BACKUP_CODES).map(|_| new_backup_code()).collect();
    let hashes: Vec<String> = codes.iter().map(|c| hash_backup(c)).collect();
    db.execute(
        "UPDATE users SET totp_secret = ?, totp_pending = NULL, totp_backup = ?, totp_step = ? WHERE id = ?",
        params![secret, json!(hashes).to_string(), step, user.id],
    )
    .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
    Ok(Json(json!({ "backupCodes": codes })).into_response())
}

#[derive(Deserialize)]
pub struct PasswordAndCode {
    password: String,
    code: String,
}

/// POST /api/me/2fa/backup {password, code}: a fresh set of backup codes (the old ones stop working).
pub async fn new_backup(
    State(app): State<App>,
    headers: HeaderMap,
    Json(req): Json<PasswordAndCode>,
) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    auth::confirm_password(&app, &user.id, &req.password).await?;
    let db = app.db.lock().unwrap();
    if !accept(&db, &user.id, &req.code) {
        return Err(err(StatusCode::FORBIDDEN, "That code isn't right."));
    }
    let codes: Vec<String> = (0..BACKUP_CODES).map(|_| new_backup_code()).collect();
    let hashes: Vec<String> = codes.iter().map(|c| hash_backup(c)).collect();
    db.execute(
        "UPDATE users SET totp_backup = ? WHERE id = ?",
        params![json!(hashes).to_string(), user.id],
    )
    .ok();
    Ok(Json(json!({ "backupCodes": codes })).into_response())
}

/// DELETE /api/me/2fa {password, code}: off again. Needs both, so an unlocked device alone can't do it.
pub async fn remove(
    State(app): State<App>,
    headers: HeaderMap,
    Json(req): Json<PasswordAndCode>,
) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    auth::confirm_password(&app, &user.id, &req.password).await?;
    let db = app.db.lock().unwrap();
    if !accept(&db, &user.id, &req.code) {
        return Err(err(StatusCode::FORBIDDEN, "That code isn't right."));
    }
    turn_off(&db, &user.id);
    Ok("ok".into_response())
}

/// Whether an account needs a code to sign in.
pub fn needed(db: &Connection, user: &str) -> bool {
    of(db, user).is_some()
}

/// Used by `db::migrate`.
pub fn migrate(db: &Connection) -> rusqlite::Result<()> {
    for (col, kind) in [
        ("totp_secret", "TEXT"),
        ("totp_pending", "TEXT"),
        ("totp_backup", "TEXT"),
        ("totp_step", "INTEGER"),
    ] {
        let has: bool = db.query_row(
            "SELECT COUNT(*) FROM pragma_table_info('users') WHERE name = ?",
            [col],
            |r| r.get::<_, i64>(0),
        )? > 0;
        if !has {
            db.execute(&format!("ALTER TABLE users ADD COLUMN {col} {kind}"), [])?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// RFC 6238's SHA-1 test vectors (the last six digits of each).
    #[test]
    fn matches_the_rfc() {
        let secret = b"12345678901234567890";
        assert_eq!(code_at(secret, 59 / 30), "287082");
        assert_eq!(code_at(secret, 1111111109 / 30), "081804");
        assert_eq!(code_at(secret, 1234567890 / 30), "005924");
        assert_eq!(code_at(secret, 2000000000 / 30), "279037");
    }

    #[test]
    fn base32_round_trip() {
        let b = random_bytes(20);
        assert_eq!(unbase32(&base32(&b)).unwrap(), b);
        assert_eq!(base32(b"foobar"), "MZXW6YTBOI");
    }

    #[test]
    fn checks_codes_and_refuses_reuse() {
        let s = base32(b"12345678901234567890");
        let at = 1234567890;
        assert_eq!(check(&s, "005924", at, 0), Some(at / 30));
        assert_eq!(check(&s, "005 924", at, 0), Some(at / 30));
        assert_eq!(
            check(&s, "005924", at, at / 30),
            None,
            "the same code twice"
        );
        assert_eq!(
            check(&s, "005924", at + 30, 0),
            Some(at / 30),
            "a step late is fine"
        );
        assert_eq!(check(&s, "005924", at + 90, 0), None, "too late");
        assert_eq!(check(&s, "123456", at, 0), None);
    }
}
