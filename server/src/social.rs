//! The people side of a server: the inbox (mentions, assignments, cards you follow), blocking,
//! reports to the admins, house rules everyone agrees to once, the word filter, and request forms.

use crate::{access, auth, chat, db, err, now, random_hex, App, ApiResult, Event};
use axum::{
    body::Bytes,
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    response::{Html, IntoResponse, Response},
    Json,
};
use rusqlite::{params, Connection, OptionalExtension};
use rustrict::{Censor, Type};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;

const DEFAULT_RULES: &str = "Be kind. No harassment, threats, hate or sexual content, and nothing illegal.\nDon't post other people's private information.\nIf something isn't OK, report it or block the person. An admin of this server looks at reports, and can remove posts and accounts.";

// ---- House rules ----

fn rules_version(db: &Connection) -> i64 {
    db::meta(db, "house_version").and_then(|v| v.parse().ok()).unwrap_or(1)
}

pub fn has_agreed(db: &Connection, user: &str) -> bool {
    db.query_row("SELECT agreed FROM users WHERE id = ?", [user], |r| r.get::<_, i64>(0)).unwrap_or(0) >= rules_version(db)
}

/// POST /api/me/agree
pub async fn agree(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    db.execute("UPDATE users SET agreed = ? WHERE id = ?", params![rules_version(&db), user.id]).ok();
    Ok("ok".into_response())
}

// ---- Word filter ----

/// Stars out the worst words (if the filter is on) and any the admin listed. People, cards and boards
/// written as `@[user:id]`, `#[card:id]` or `#[board:id]` are left alone: their ids are random letters
/// and digits that sometimes look like a rude word, and starring one out would lose the mention.
pub fn filter(db: &Connection, text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    loop {
        let next = ["@[user:", "#[card:", "#[board:"].iter().filter_map(|t| rest.find(t)).min();
        let Some((start, end)) = next.and_then(|i| rest[i..].find(']').map(|e| (i, i + e + 1))) else { break };
        out.push_str(&filter_words(db, &rest[..start]));
        out.push_str(&rest[start..end]);
        rest = &rest[end..];
    }
    out.push_str(&filter_words(db, rest));
    out
}

fn filter_words(db: &Connection, text: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    let mut out = text.to_string();
    if db::meta(db, "filter").as_deref() != Some("off") {
        let (clean, found) = Censor::from_str(text).with_censor_threshold(Type::SEVERE).censor_and_analyze();
        if found.is(Type::SEVERE) {
            out = clean;
        }
    }
    for word in db::meta(db, "filter_words").unwrap_or_default().lines().map(str::trim).filter(|w| !w.is_empty()) {
        out = star_out(&out, word);
    }
    out
}

/// Replace whole-word matches of `word` (any case) with stars.
fn star_out(text: &str, word: &str) -> String {
    let (t, w): (Vec<char>, Vec<char>) = (text.chars().collect(), word.chars().collect());
    let same = |a: char, b: char| a == b || a.to_lowercase().eq(b.to_lowercase());
    let mut out = String::new();
    let mut i = 0;
    while i < t.len() {
        let end = i + w.len();
        let hit = end <= t.len() && (0..w.len()).all(|k| same(t[i + k], w[k])) && (i == 0 || !t[i - 1].is_alphanumeric()) && (end == t.len() || !t[end].is_alphanumeric());
        if hit {
            out.extend(std::iter::repeat_n('*', w.len()));
            i = end;
        } else {
            out.push(t[i]);
            i += 1;
        }
    }
    out
}

// ---- Inbox ----

/// The user ids in `@[user:id]` mentions.
pub fn mentions(text: &str) -> BTreeSet<String> {
    text.split("@[user:").skip(1).filter_map(|s| s.split_once(']').map(|(id, _)| id.to_string())).filter(|id| id.len() <= 64).collect()
}

/// Put something in someone's inbox (not your own doing, and not from someone they blocked).
#[allow(clippy::too_many_arguments)]
pub fn notify(app: &App, db: &Connection, to: &str, kind: &str, board: &str, card: Option<&str>, from: &db::User, text: &str) {
    if to == from.id || is_blocked(db, to, &from.id) {
        return;
    }
    let text: String = text.chars().take(300).collect();
    let board = Some(board).filter(|b| !b.is_empty());
    db.execute(
        "INSERT INTO inbox (user_id, kind, board_id, card_id, from_user, from_name, text, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        params![to, kind, board, card, from.id, from.display_name, text, now()],
    )
    .ok();
    // The newest 200 are kept.
    db.execute("DELETE FROM inbox WHERE user_id = ?1 AND id NOT IN (SELECT id FROM inbox WHERE user_id = ?1 ORDER BY id DESC LIMIT 200)", [to]).ok();
    app.send(Event { users: vec![to.to_string()], kind: "inbox", from: String::new(), json: "{}".into() });
}

fn is_blocked(db: &Connection, user: &str, other: &str) -> bool {
    db.query_row("SELECT 1 FROM blocks WHERE user_id = ? AND blocked_id = ?", params![user, other], |_| Ok(())).is_ok()
}

/// What a card change means for people: newly assigned, mentioned in a comment, or following the card.
pub fn card_changed(app: &App, db: &Connection, old: Option<&Value>, new: &Value, by: &db::User) {
    let (Some(id), Some(board)) = (new["id"].as_str(), new["boardId"].as_str()) else { return };
    let members = db::members(db, board).unwrap_or_default();
    let sees = |u: &str| access::of(db, board, u).is_some_and(|a| a.sees(new["listId"].as_str()));
    let none = Value::Null;
    let was = old.unwrap_or(&none);
    let has = |v: &Value, name: &str| v["assignees"].as_array().is_some_and(|a| a.iter().any(|x| x == name));
    let mut told = BTreeSet::new();
    for m in &members {
        if has(new, &m.display_name) && !has(was, &m.display_name) && sees(&m.user_id) {
            notify(app, db, &m.user_id, "assigned", board, Some(id), by, "");
            told.insert(m.user_id.clone());
        }
    }
    if old.is_none() {
        return; // a new card: nobody follows it yet, and copied comments aren't news
    }
    let mut st = db.prepare("SELECT user_id FROM watching WHERE card_id = ?").unwrap();
    let mut followers: BTreeSet<String> = st.query_map([id], |r| r.get(0)).unwrap().flatten().collect();
    followers.extend(members.iter().filter(|m| has(new, &m.display_name)).map(|m| m.user_id.clone()));
    let known: Vec<&Value> = was["comments"].as_array().into_iter().flatten().map(|c| &c["id"]).collect();
    for c in new["comments"].as_array().into_iter().flatten().filter(|c| !known.contains(&&c["id"])) {
        let text = c["text"].as_str().unwrap_or("");
        let mentioned = mentions(text);
        for u in mentioned.iter().filter(|u| sees(u)) {
            notify(app, db, u, "mention", board, Some(id), by, text);
        }
        for u in followers.iter().filter(|u| !mentioned.contains(*u) && sees(u)) {
            notify(app, db, u, "comment", board, Some(id), by, text);
        }
    }
    let kind = if new["progress"] == "completed" && was["progress"] != "completed" {
        "done"
    } else if new["listId"] != was["listId"] {
        "moved"
    } else if new["dueDate"] != was["dueDate"] {
        "due"
    } else {
        return;
    };
    for u in followers.iter().filter(|u| !told.contains(*u) && sees(u)) {
        notify(app, db, u, kind, board, Some(id), by, "");
    }
}

/// New comments are always signed by the person sending them; nobody can change someone else's words.
pub fn sign_comments(db: &Connection, old: Option<&Value>, new: &mut Value, by: &db::User) {
    let before: Vec<Value> = old.and_then(|o| o["comments"].as_array()).cloned().unwrap_or_default();
    let Some(list) = new["comments"].as_array_mut() else { return };
    for c in list {
        match before.iter().find(|b| b["id"] == c["id"]) {
            Some(b) if b["authorId"].is_string() && b["authorId"] != by.id.as_str() => *c = b.clone(),
            Some(b) if b == c => {}
            _ if old.is_none() && c["authorId"] != by.id.as_str() => {
                // Came along with a restored, copied or imported card: the name stays, the account doesn't.
                c.as_object_mut().map(|o| o.remove("authorId"));
            }
            b => {
                if b.is_none() || c["authorId"].is_string() {
                    c["authorId"] = json!(by.id);
                    c["author"] = json!(by.display_name);
                }
                if let Some(t) = c["text"].as_str() {
                    c["text"] = json!(filter(db, t));
                }
            }
        }
    }
}

/// GET /api/social: your inbox, unread chats, who you blocked, what you follow, and the house rules.
pub async fn social(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let mut st = db.prepare("SELECT id, kind, board_id, card_id, from_user, from_name, text, created, seen FROM inbox WHERE user_id = ? ORDER BY id DESC LIMIT 100").unwrap();
    let inbox: Vec<Value> = st
        .query_map([&user.id], |r| {
            Ok(json!({ "id": r.get::<_, i64>(0)?, "kind": r.get::<_, String>(1)?, "boardId": r.get::<_, Option<String>>(2)?, "cardId": r.get::<_, Option<String>>(3)?,
                "fromId": r.get::<_, Option<String>>(4)?, "from": r.get::<_, String>(5)?, "text": r.get::<_, String>(6)?, "createdAt": r.get::<_, i64>(7)? * 1000, "seen": r.get::<_, i64>(8)? != 0 }))
        })
        .unwrap()
        .flatten()
        // Only what they can still open.
        .filter(|i| match (i["cardId"].as_str(), i["boardId"].as_str()) {
            (Some(c), _) => access::sees_card(&db, c, &user.id),
            (None, Some(b)) => chat::may_read(&db, b, &user.id),
            _ => i["kind"] != "report" || user.is_admin,
        })
        .collect();
    let ids = |sql: &str| -> Vec<String> { db.prepare(sql).unwrap().query_map([&user.id], |r| r.get(0)).unwrap().flatten().collect() };
    let mut chats = serde_json::Map::new();
    for b in ids("SELECT board_id FROM members WHERE user_id = ?") {
        if may_count(&db, &b, &user.id) {
            let n: i64 = db
                .query_row(
                    "SELECT COUNT(*) FROM messages WHERE board_id = ?1 AND user_id != ?2 AND id > COALESCE((SELECT last_read FROM chat_reads WHERE board_id = ?1 AND user_id = ?2), 0)
                     AND user_id NOT IN (SELECT blocked_id FROM blocks WHERE user_id = ?2)",
                    params![b, user.id],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            chats.insert(b, json!(n));
        }
    }
    let reports: i64 = if user.is_admin { db.query_row("SELECT COUNT(*) FROM reports", [], |r| r.get(0)).unwrap_or(0) } else { 0 };
    Ok(Json(json!({
        "inbox": inbox,
        "chats": chats,
        "blocked": ids("SELECT blocked_id FROM blocks WHERE user_id = ?"),
        "watching": ids("SELECT card_id FROM watching WHERE user_id = ?"),
        "agreed": has_agreed(&db, &user.id),
        "houseRules": db::meta(&db, "house_rules").unwrap_or_else(|| DEFAULT_RULES.into()),
        "ownRules": db::meta(&db, "house_rules").is_some(),
        "reports": reports,
    }))
    .into_response())
}

fn may_count(db: &Connection, board: &str, user: &str) -> bool {
    chat::may_read(db, board, user)
}

#[derive(Deserialize)]
pub struct Seen {
    /// One item, or none for all of them.
    id: Option<i64>,
}

/// POST /api/inbox/seen
pub async fn seen(State(app): State<App>, headers: HeaderMap, Json(req): Json<Seen>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    db.execute("UPDATE inbox SET seen = 1 WHERE user_id = ?1 AND (?2 IS NULL OR id = ?2)", params![user.id, req.id]).ok();
    Ok("ok".into_response())
}

/// POST /api/cards/{id}/watch: follow a card, or stop.
pub async fn watch(State(app): State<App>, headers: HeaderMap, Path(card): Path<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    if !access::sees_card(&db, &card, &user.id) {
        return Err(err(StatusCode::NOT_FOUND, "No such card"));
    }
    let on = db.execute("DELETE FROM watching WHERE user_id = ? AND card_id = ?", params![user.id, card]).unwrap_or(0) == 0;
    if on {
        db.execute("INSERT INTO watching (user_id, card_id) VALUES (?, ?)", params![user.id, card]).ok();
    }
    Ok(Json(json!({ "on": on })).into_response())
}

/// POST /api/users/{id}/block: block someone, or unblock them.
pub async fn block(State(app): State<App>, headers: HeaderMap, Path(other): Path<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    if other == user.id || db::user_by_id(&db, &other).ok().flatten().is_none() {
        return Err(err(StatusCode::BAD_REQUEST, "No such person"));
    }
    let on = db.execute("DELETE FROM blocks WHERE user_id = ? AND blocked_id = ?", params![user.id, other]).unwrap_or(0) == 0;
    if on {
        db.execute("INSERT INTO blocks (user_id, blocked_id) VALUES (?, ?)", params![user.id, other]).ok();
    }
    Ok(Json(json!({ "on": on })).into_response())
}

// ---- Reports ----

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportReq {
    /// "message", "comment" or "user".
    kind: String,
    id: String,
    card_id: Option<String>,
    #[serde(default)]
    reason: String,
}

/// POST /api/report: tell the admins. The text is looked up here, so a report can't be made up.
pub async fn report(State(app): State<App>, headers: HeaderMap, Json(req): Json<ReportReq>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let gone = || err(StatusCode::NOT_FOUND, "That's already gone.");
    let (board, about, name, text): (Option<String>, Option<String>, String, String) = match req.kind.as_str() {
        "message" => db
            .query_row("SELECT board_id, user_id, author, text || CASE files WHEN '[]' THEN '' ELSE ' ' || files END FROM messages WHERE id = ?", [req.id.parse::<i64>().unwrap_or(0)], |r| {
                Ok((Some(r.get::<_, String>(0)?), Some(r.get(1)?), r.get(2)?, r.get(3)?))
            })
            .ok()
            .filter(|m| m.0.as_deref().is_some_and(|b| chat::may_read(&db, b, &user.id)))
            .ok_or_else(gone)?,
        "comment" => {
            let card = req.card_id.as_deref().unwrap_or("");
            if !access::sees_card(&db, card, &user.id) {
                return Err(gone());
            }
            let (board, data): (String, String) = db.query_row("SELECT board_id, data FROM cards WHERE id = ?", [card], |r| Ok((r.get(0)?, r.get(1)?))).map_err(|_| gone())?;
            let v: Value = serde_json::from_str(&data).unwrap_or(Value::Null);
            let c = v["comments"].as_array().into_iter().flatten().find(|c| c["id"] == req.id.as_str()).ok_or_else(gone)?;
            (Some(board), c["authorId"].as_str().map(str::to_string), c["author"].as_str().unwrap_or("?").into(), c["text"].as_str().unwrap_or("").into())
        }
        "user" => {
            let u = db::user_by_id(&db, &req.id).ok().flatten().ok_or_else(gone)?;
            (None, Some(u.id), u.display_name, String::new())
        }
        _ => return Err(err(StatusCode::BAD_REQUEST, "Nothing to report")),
    };
    let dup = db.query_row("SELECT 1 FROM reports WHERE reporter = ? AND kind = ? AND target_id = ?", params![user.id, req.kind, req.id], |_| Ok(())).is_ok();
    if !dup {
        db.execute(
            "INSERT INTO reports (reporter, kind, board_id, card_id, target_id, about_user, about_name, text, reason, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![user.id, req.kind, board, req.card_id, req.id, about, name, text, req.reason.chars().take(500).collect::<String>(), now()],
        )
        .ok();
        for a in db::all_users(&db).unwrap_or_default().into_iter().filter(|u| u.is_admin && !u.disabled) {
            notify(&app, &db, &a.id, "report", "", None, &user, "");
        }
    }
    Ok("ok".into_response())
}

/// GET /api/admin/safety: open reports, the house rules and the word filter.
pub async fn safety(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let mut st = db
        .prepare("SELECT r.id, r.kind, r.about_user, r.about_name, r.text, r.reason, r.created, COALESCE(u.display_name, '?') FROM reports r LEFT JOIN users u ON u.id = r.reporter ORDER BY r.id DESC")
        .unwrap();
    let reports: Vec<Value> = st
        .query_map([], |r| {
            Ok(json!({ "id": r.get::<_, i64>(0)?, "kind": r.get::<_, String>(1)?, "aboutId": r.get::<_, Option<String>>(2)?, "about": r.get::<_, String>(3)?, "text": r.get::<_, String>(4)?,
                "reason": r.get::<_, String>(5)?, "createdAt": r.get::<_, i64>(6)? * 1000, "by": r.get::<_, String>(7)? }))
        })
        .unwrap()
        .flatten()
        .collect();
    Ok(Json(json!({
        "reports": reports,
        "houseRules": db::meta(&db, "house_rules").unwrap_or_else(|| DEFAULT_RULES.into()),
        "filter": db::meta(&db, "filter").as_deref() != Some("off"),
        "words": db::meta(&db, "filter_words").unwrap_or_default(),
    }))
    .into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafetyReq {
    house_rules: Option<String>,
    filter: Option<bool>,
    words: Option<String>,
}

/// POST /api/admin/safety: new house rules are shown to everyone once more.
pub async fn set_safety(State(app): State<App>, headers: HeaderMap, Json(req): Json<SafetyReq>) -> ApiResult {
    let me = auth::require_admin(&app, &headers)?;
    let db = app.db.lock().unwrap();
    if let Some(text) = req.house_rules.map(|t| t.trim().chars().take(5000).collect::<String>()).filter(|t| !t.is_empty()) {
        if db::meta(&db, "house_rules").as_deref().unwrap_or(DEFAULT_RULES) != text {
            db::set_meta(&db, "house_rules", &text);
            let v = rules_version(&db) + 1;
            db::set_meta(&db, "house_version", &v.to_string());
            db.execute("UPDATE users SET agreed = ? WHERE id = ?", params![v, me.id]).ok();
        }
    }
    if let Some(on) = req.filter {
        db::set_meta(&db, "filter", if on { "on" } else { "off" });
    }
    if let Some(w) = req.words {
        db::set_meta(&db, "filter_words", &w.chars().take(20_000).collect::<String>());
    }
    Ok("ok".into_response())
}

/// POST /api/admin/reports/{id}/{action}: "remove" takes the post down; both close the report.
pub async fn resolve(State(app): State<App>, headers: HeaderMap, Path((id, action)): Path<(i64, String)>) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let (kind, board, card, target): (String, Option<String>, Option<String>, String) = db
        .query_row("SELECT kind, board_id, card_id, target_id FROM reports WHERE id = ?", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .map_err(|_| err(StatusCode::NOT_FOUND, "That report is already closed."))?;
    if action == "remove" {
        match (kind.as_str(), board, card) {
            ("message", Some(board), _) => chat::delete_message(&app, &db, target.parse().unwrap_or(0), &board),
            ("comment", Some(_), Some(card)) => {
                let row: Option<(String, String)> = db.query_row("SELECT board_id, data FROM cards WHERE id = ?", [&card], |r| Ok((r.get(0)?, r.get(1)?))).optional().ok().flatten();
                if let Some((board, data)) = row {
                    let mut v: Value = serde_json::from_str(&data).unwrap_or(Value::Null);
                    if let Some(c) = v["comments"].as_array_mut() {
                        c.retain(|c| c["id"] != target.as_str());
                        db.execute("UPDATE cards SET data = ?, updated = ? WHERE id = ?", params![v.to_string(), now(), card]).ok();
                    }
                    app.send(Event { users: db::member_ids(&db, &board).unwrap_or_default(), kind: "reload", from: String::new(), json: "{}".into() });
                }
            }
            _ => {}
        }
    }
    db.execute("DELETE FROM reports WHERE kind = ? AND target_id = ?", params![kind, target]).ok();
    Ok("ok".into_response())
}

// ---- Request forms ----

/// A board's form: people without an account fill it in, and it becomes a card.
pub fn form_of(db: &Connection, board: &str) -> Option<Value> {
    let (token, data): (String, String) = db.query_row("SELECT token, data FROM forms WHERE board_id = ?", [board], |r| Ok((r.get(0)?, r.get(1)?))).optional().ok().flatten()?;
    let mut v: Value = serde_json::from_str(&data).ok()?;
    v["path"] = json!(format!("/form/{token}"));
    Some(v)
}

fn require_owner(db: &Connection, board: &str, user: &db::User) -> Result<(), Response> {
    let owner = db::board_owner(db, board).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "No such board"))?;
    if owner != user.id && !user.is_admin {
        return Err(err(StatusCode::FORBIDDEN, "Only the board's owner can change that."));
    }
    Ok(())
}

/// GET /api/boards/{id}/form
pub async fn get_form(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    require_owner(&db, &board, &user)?;
    Ok(Json(form_of(&db, &board)).into_response())
}

/// POST /api/boards/{id}/form: turn it on, or change it. `newLink` makes the old link stop working.
pub async fn set_form(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>, Json(req): Json<Value>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    require_owner(&db, &board, &user)?;
    let list = req["listId"].as_str().unwrap_or("");
    if db.query_row("SELECT 1 FROM lists WHERE id = ? AND board_id = ?", params![list, board], |_| Ok(())).is_err() {
        return Err(err(StatusCode::BAD_REQUEST, "Pick the bucket for new requests."));
    }
    let short = |k: &str, n: usize| req[k].as_str().unwrap_or("").trim().chars().take(n).collect::<String>();
    let mut data = json!({ "listId": list, "title": short("title", 120), "intro": short("intro", 1000), "lang": short("lang", 10), "labels": {} });
    // The form's own words, in the owner's language.
    for k in ["name", "what", "details", "send", "thanks", "another"] {
        data["labels"][k] = json!(req["labels"][k].as_str().unwrap_or("").chars().take(120).collect::<String>());
    }
    db.execute("INSERT INTO forms (board_id, token, data) VALUES (?1, ?2, ?3) ON CONFLICT(board_id) DO UPDATE SET data = ?3", params![board, random_hex(12), data.to_string()]).ok();
    if req["newLink"] == true {
        db.execute("UPDATE forms SET token = ? WHERE board_id = ?", params![random_hex(12), board]).ok();
    }
    Ok(Json(form_of(&db, &board)).into_response())
}

/// DELETE /api/boards/{id}/form
pub async fn remove_form(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    require_owner(&db, &board, &user)?;
    db.execute("DELETE FROM forms WHERE board_id = ?", [&board]).ok();
    Ok("ok".into_response())
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn form_page(form: &Value, body: &str, status: StatusCode) -> Response {
    const CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
    let html = format!(
        "<!doctype html><html lang=\"{}\"><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\"><meta name=robots content=noindex><title>{title}</title><style>\
         :root{{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif}}body{{max-width:34rem;margin:2rem auto;padding:0 1rem}}label{{display:block;margin:1rem 0 .3rem;font-weight:600}}\
         input,textarea{{width:100%;box-sizing:border-box;font:inherit;padding:.6rem;border:1px solid #8888;border-radius:8px}}textarea{{min-height:8rem}}\
         button{{margin-top:1.2rem;font:inherit;font-weight:600;padding:.6rem 1.4rem;border:0;border-radius:8px;background:#1f6fa9;color:#fff}}.hp{{position:absolute;left:-9999px}}p{{white-space:pre-wrap}}\
         </style><h1>{title}</h1>{body}</html>",
        esc(form["lang"].as_str().unwrap_or("en")),
        title = esc(form["title"].as_str().unwrap_or("")),
    );
    (status, [(header::CONTENT_SECURITY_POLICY, CSP), (header::X_CONTENT_TYPE_OPTIONS, "nosniff"), (header::REFERRER_POLICY, "same-origin"), (header::CACHE_CONTROL, "no-store")], Html(html)).into_response()
}

fn find_form(db: &Connection, token: &str) -> Option<(String, Value)> {
    let (board, data): (String, String) = db.query_row("SELECT board_id, data FROM forms WHERE token = ?", [token], |r| Ok((r.get(0)?, r.get(1)?))).optional().ok().flatten()?;
    Some((board, serde_json::from_str(&data).ok()?))
}

/// GET /form/{token}: the form, for anyone with the link.
pub async fn show_form(State(app): State<App>, Path(token): Path<String>) -> Response {
    let Some((_, f)) = find_form(&app.db.lock().unwrap(), &token) else { return StatusCode::NOT_FOUND.into_response() };
    let l = |k: &str| esc(f["labels"][k].as_str().unwrap_or(""));
    let body = format!(
        "<p>{}</p><form method=post><label for=n>{}</label><input id=n name=name maxlength=80 required autocomplete=name><label for=w>{}</label><input id=w name=what maxlength=200 required>\
         <label for=d>{}</label><textarea id=d name=details maxlength=4000></textarea><input class=hp name=website tabindex=-1 autocomplete=off aria-hidden=true><button>{}</button></form>",
        esc(f["intro"].as_str().unwrap_or("")),
        l("name"),
        l("what"),
        l("details"),
        l("send")
    );
    form_page(&f, &body, StatusCode::OK)
}

/// Fields of a plain HTML form (`a=b&c=d`).
fn fields(body: &[u8]) -> std::collections::HashMap<String, String> {
    String::from_utf8_lossy(body)
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .map(|(k, v)| (k.to_string(), crate::files::percent_decode(&v.replace('+', " "))))
        .collect()
}

/// POST /form/{token}: a new card in the form's bucket.
pub async fn send_form(State(app): State<App>, Path(token): Path<String>, body: Bytes) -> Response {
    let f = if body.len() > 40_000 { return StatusCode::PAYLOAD_TOO_LARGE.into_response() } else { fields(&body) };
    let get = |k: &str, n: usize| f.get(k).map(|s| s.trim().chars().take(n).collect::<String>()).unwrap_or_default();
    let db = app.db.lock().unwrap();
    let Some((board, form)) = find_form(&db, &token) else { return StatusCode::NOT_FOUND.into_response() };
    let thanks = || form_page(&form, &format!("<p>{}</p><p><a href=\"\">{}</a></p>", esc(form["labels"]["thanks"].as_str().unwrap_or("")), esc(form["labels"]["another"].as_str().unwrap_or(""))), StatusCode::OK);
    let (name, what, details) = (get("name", 80), get("what", 200), get("details", 4000));
    // Filled in by a robot: say thanks and drop it.
    if !get("website", 10).is_empty() || what.is_empty() || name.is_empty() {
        return thanks();
    }
    // At most 30 an hour per form.
    let recent: i64 = db
        .query_row("SELECT COUNT(*) FROM cards WHERE board_id = ? AND id LIKE 'form-%' AND updated > ?", params![board, now() - 3600], |r| r.get(0))
        .unwrap_or(0);
    if recent >= 30 {
        return form_page(&form, "<p>Too many requests right now. Please try again in an hour.</p>", StatusCode::TOO_MANY_REQUESTS);
    }
    let list = form["listId"].as_str().unwrap_or("");
    if db.query_row("SELECT 1 FROM lists WHERE id = ? AND board_id = ?", params![list, board], |_| Ok(())).is_err() {
        return StatusCode::NOT_FOUND.into_response();
    }
    let ms = now() * 1000;
    let top: f64 = {
        let mut st = db.prepare("SELECT data FROM cards WHERE board_id = ?").unwrap();
        let min = st.query_map([&board], |r| r.get::<_, String>(0)).unwrap().flatten().filter_map(|d| serde_json::from_str::<Value>(&d).ok()).filter(|c| c["listId"] == list).filter_map(|c| c["order"].as_f64()).fold(0.0, f64::min);
        min - 1.0
    };
    // Typed by a stranger: shown as plain text, never as formatting (it could hide a link).
    let plain: String = details.lines().map(|l| format!("    {l}\n")).collect();
    let who = form["labels"]["name"].as_str().unwrap_or("Name");
    let card = json!({
        "id": format!("form-{}", random_hex(8)), "boardId": board, "listId": list, "title": filter(&db, &what),
        "description": filter(&db, &format!("    {who}: {name}\n\n{plain}")).trim_end(),
        "labelIds": [], "priority": "medium", "progress": "notStarted", "startDate": null, "dueDate": null, "checklist": [], "attachments": [], "comments": [],
        "assignees": [], "links": [], "recurrence": null, "cover": null, "coverImage": null, "coverSize": "strip", "activity": [{ "at": ms, "kind": "created", "by": name }],
        "time": [], "estimate": null, "reminder": null, "fields": {}, "order": top, "archived": false, "createdAt": ms, "updatedAt": ms, "completedAt": null
    });
    db.execute("INSERT INTO cards (id, board_id, data, updated) VALUES (?, ?, ?, ?)", params![card["id"].as_str(), board, card.to_string(), now()]).ok();
    crate::sync::send_ops(&app, &db, "", &[], &[], &[card.clone()], &json!({ "lists": [], "cards": [], "boards": [] }), &db::member_ids(&db, &board).unwrap_or_default());
    if let Some(owner) = db::board_owner(&db, &board).ok().flatten() {
        let from = db::User { id: String::new(), username: String::new(), display_name: name, is_admin: false, disabled: false, created: 0, last_login: None };
        notify(&app, &db, &owner, "request", &board, card["id"].as_str(), &from, "");
    }
    thanks()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mentions_survive_the_word_filter() {
        let dir = std::env::temp_dir().join(format!("zomello-filter-{}", crate::random_hex(4)));
        std::fs::create_dir_all(&dir).unwrap();
        let db = db::open(&dir.join("z.db")).unwrap();
        // Ids like these used to come out partly starred.
        for id in ["17d4a172daa447f49ec72f86", "5461fd8adf99997434a09f2e", "72a6892647e4c55925ffb0b4"] {
            let t = format!("hi @[user:{id}] see #[card:{id}] on #[board:{id}]");
            assert_eq!(filter(&db, &t), t);
        }
        db::set_meta(&db, "filter_words", "beans");
        assert_eq!(filter(&db, "beans @[user:beans] beans"), "***** @[user:beans] *****");
        assert_eq!(filter(&db, "beans @[user:unclosed beans"), "***** @[user:unclosed *****");
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn finds_mentions_and_stars_out_whole_words() {
        assert_eq!(mentions("hi @[user:abc] and @[user:def], not @[user:").into_iter().collect::<Vec<_>>(), ["abc", "def"]);
        assert_eq!(star_out("Beans, beanstalk, BEANS", "beans"), "*****, beanstalk, *****");
    }
}
