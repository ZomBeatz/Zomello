//! A board's chat (off until its owner turns it on), and the board's permission style and roles.
//!
//! Messages keep people and cards as `@[user:id]`, `#[card:id]` and `#[board:id]`. The app fills in the
//! names from what the reader can see, so linking a card never shows its title to someone who can't open it.

use crate::{access, auth, db, err, now, social, App, ApiResult, Event};
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;

const PAGE: i64 = 50;
const MAX_TEXT: usize = 4000;

fn chat_on(db: &Connection, board: &str) -> bool {
    db.query_row("SELECT chat FROM board_opts WHERE board_id = ?", [board], |r| r.get::<_, i64>(0)).optional().ok().flatten() == Some(1)
}

pub fn may_read(db: &Connection, board: &str, user: &str) -> bool {
    chat_on(db, board) && access::of(db, board, user).is_some_and(|a| a.chat != "none")
}

/// The person's access, if the chat is on and they may read it.
fn reader(db: &Connection, board: &str, user: &str) -> Result<access::Access, Response> {
    let a = access::of(db, board, user).ok_or_else(|| err(StatusCode::FORBIDDEN, "That board isn't shared with you."))?;
    if !chat_on(db, board) || a.chat == "none" {
        return Err(err(StatusCode::FORBIDDEN, "This board's chat isn't open to you."));
    }
    Ok(a)
}

fn writer(db: &Connection, board: &str, user: &str) -> Result<access::Access, Response> {
    let a = reader(db, board, user)?;
    if a.chat != "write" {
        return Err(err(StatusCode::FORBIDDEN, "You can read this chat, but not write in it."));
    }
    if !social::has_agreed(db, user) {
        return Err(err(StatusCode::FORBIDDEN, "Agree to the house rules first (reload the page)."));
    }
    Ok(a)
}

fn readers(db: &Connection, board: &str) -> Vec<String> {
    db::member_ids(db, board).unwrap_or_default().into_iter().filter(|u| may_read(db, board, u)).collect()
}

fn message(db: &Connection, id: i64) -> Option<Value> {
    let mut m = db
        .query_row(
            "SELECT m.id, m.board_id, m.user_id, COALESCE(u.display_name, m.author), m.text, m.files, m.reply_to, m.created, m.edited
             FROM messages m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ?",
            [id],
            |r| {
                Ok(json!({ "id": r.get::<_, i64>(0)?, "boardId": r.get::<_, String>(1)?, "userId": r.get::<_, String>(2)?, "author": r.get::<_, String>(3)?,
                    "text": r.get::<_, String>(4)?, "files": serde_json::from_str::<Value>(&r.get::<_, String>(5)?).unwrap_or(json!([])),
                    "replyTo": r.get::<_, Option<i64>>(6)?, "createdAt": r.get::<_, i64>(7)? * 1000, "edited": r.get::<_, Option<i64>>(8)?.is_some() }))
            },
        )
        .optional()
        .ok()
        .flatten()?;
    let mut st = db.prepare("SELECT emoji, user_id FROM reactions WHERE message_id = ? ORDER BY rowid").ok()?;
    let mut reactions: Vec<(String, Vec<String>)> = vec![];
    for (emoji, user) in st.query_map([id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).ok()?.flatten() {
        match reactions.iter_mut().find(|(e, _)| *e == emoji) {
            Some((_, users)) => users.push(user),
            None => reactions.push((emoji, vec![user])),
        }
    }
    m["reactions"] = reactions.into_iter().map(|(emoji, users)| json!({ "emoji": emoji, "users": users })).collect();
    Some(m)
}

/// Where a message is and who wrote it.
fn place(db: &Connection, id: i64) -> Result<(String, String), Response> {
    db.query_row("SELECT board_id, user_id FROM messages WHERE id = ?", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
        .ok()
        .flatten()
        .ok_or_else(|| err(StatusCode::NOT_FOUND, "That message is gone."))
}

/// Tell everyone who can read the chat (this tab too: it shows what the server kept).
fn tell(app: &App, db: &Connection, board: &str, json: Value) {
    app.send(Event { users: readers(db, board), kind: "chat", from: String::new(), json: json.to_string() });
}

#[derive(Deserialize)]
pub struct PageQuery {
    before: Option<i64>,
}

/// GET /api/boards/{id}/chat: the latest messages (or the ones before `before`), oldest first.
pub async fn list(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>, Query(q): Query<PageQuery>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    reader(&db, &board, &user.id)?;
    let mut st = db.prepare("SELECT id FROM messages WHERE board_id = ? AND id < ? ORDER BY id DESC LIMIT ?").unwrap();
    let mut ids: Vec<i64> = st.query_map(params![board, q.before.unwrap_or(i64::MAX), PAGE], |r| r.get(0)).unwrap().flatten().collect();
    ids.reverse();
    let last_read: i64 = db.query_row("SELECT last_read FROM chat_reads WHERE board_id = ? AND user_id = ?", params![board, user.id], |r| r.get(0)).unwrap_or(0);
    let messages: Vec<Value> = ids.iter().filter_map(|id| message(&db, *id)).collect();
    Ok(Json(json!({ "more": ids.len() as i64 == PAGE, "messages": messages, "lastRead": last_read })).into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Post {
    #[serde(default)]
    text: String,
    #[serde(default)]
    files: Vec<Value>,
    reply_to: Option<i64>,
}

fn clean(db: &Connection, text: &str) -> Result<String, Response> {
    if text.chars().count() > MAX_TEXT {
        return Err(err(StatusCode::BAD_REQUEST, "That message is too long (4,000 characters at most)."));
    }
    Ok(social::filter(db, text.trim()))
}

/// POST /api/boards/{id}/chat
pub async fn post(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>, Json(req): Json<Post>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    writer(&db, &board, &user.id)?;
    let recent: i64 = db.query_row("SELECT COUNT(*) FROM messages WHERE user_id = ? AND created > ?", params![user.id, now() - 10], |r| r.get(0)).unwrap_or(0);
    if recent >= 15 {
        return Err(err(StatusCode::TOO_MANY_REQUESTS, "Slow down a little, then try again."));
    }
    let text = clean(&db, &req.text)?;
    // Only files this person uploaded.
    let files: Vec<Value> = req
        .files
        .iter()
        .take(10)
        .filter(|f| {
            let url = f["url"].as_str().unwrap_or("");
            db.query_row("SELECT 1 FROM attachments WHERE rel = ? AND uploader = ?", params![url, user.id], |_| Ok(())).is_ok()
        })
        .map(|f| json!({ "url": f["url"], "name": f["name"].as_str().unwrap_or("file").chars().take(200).collect::<String>() }))
        .collect();
    if text.is_empty() && files.is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "Write something first."));
    }
    let reply_author: Option<String> = req
        .reply_to
        .and_then(|id| db.query_row("SELECT user_id FROM messages WHERE id = ? AND board_id = ?", params![id, board], |r| r.get(0)).optional().ok().flatten());
    db.execute(
        "INSERT INTO messages (board_id, user_id, author, text, files, reply_to, created) VALUES (?, ?, ?, ?, ?, ?, ?)",
        params![board, user.id, user.display_name, text, json!(files).to_string(), reply_author.as_ref().and(req.reply_to), now()],
    )
    .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
    let id = db.last_insert_rowid();
    db.execute("INSERT OR REPLACE INTO chat_reads (board_id, user_id, last_read) VALUES (?, ?, ?)", params![board, user.id, id]).ok();
    let mentioned = social::mentions(&text);
    // People told about it in their inbox (a mention or a reply) aren't pushed the message again.
    let mut told = BTreeSet::new();
    for who in &mentioned {
        if may_read(&db, &board, who) && social::notify(&app, &db, who, "chat-mention", &board, None, &user, &text) {
            told.insert(who.clone());
        }
    }
    if let Some(who) = reply_author.filter(|w| !mentioned.contains(w) && may_read(&db, &board, w)) {
        if social::notify(&app, &db, &who, "chat-reply", &board, None, &user, &text) {
            told.insert(who);
        }
    }
    let m = message(&db, id).unwrap_or(Value::Null);
    // "new": a message just sent (edits and reactions send the message again without it), for notifications.
    let to = readers(&db, &board);
    app.send(Event { users: to.clone(), kind: "chat", from: String::new(), json: json!({ "boardId": board, "message": m, "new": true }).to_string() });
    crate::push::chat(&app, &db, &board, &to, &user, &text, &files, &told);
    Ok(Json(m).into_response())
}

#[derive(Deserialize)]
pub struct Edit {
    text: String,
}

/// PATCH /api/chat/{id}: change your own message.
pub async fn edit(State(app): State<App>, headers: HeaderMap, Path(id): Path<i64>, Json(req): Json<Edit>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let (board, author) = place(&db, id)?;
    writer(&db, &board, &user.id)?;
    if author != user.id {
        return Err(err(StatusCode::FORBIDDEN, "You can only change your own messages."));
    }
    let text = clean(&db, &req.text)?;
    if text.is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "Write something first."));
    }
    db.execute("UPDATE messages SET text = ?, edited = ? WHERE id = ?", params![text, now(), id]).ok();
    tell(&app, &db, &board, json!({ "boardId": board, "message": message(&db, id) }));
    Ok("ok".into_response())
}

/// Remove a message and tell everyone reading.
pub fn delete_message(app: &App, db: &Connection, id: i64, board: &str) {
    db.execute("DELETE FROM messages WHERE id = ?", [id]).ok();
    tell(app, db, board, json!({ "boardId": board, "deleted": id }));
}

/// DELETE /api/chat/{id}: your own, or anyone's if you look after the chat (or are an admin).
pub async fn remove(State(app): State<App>, headers: HeaderMap, Path(id): Path<i64>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let (board, author) = place(&db, id)?;
    let a = access::of(&db, &board, &user.id);
    if !(user.is_admin || a.is_some_and(|a| a.moderate || author == user.id)) {
        return Err(err(StatusCode::FORBIDDEN, "You can only delete your own messages."));
    }
    delete_message(&app, &db, id, &board);
    Ok("ok".into_response())
}

#[derive(Deserialize)]
pub struct React {
    emoji: String,
}

/// POST /api/chat/{id}/react: add your reaction, or take it back.
pub async fn react(State(app): State<App>, headers: HeaderMap, Path(id): Path<i64>, Json(req): Json<React>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let (board, _) = place(&db, id)?;
    writer(&db, &board, &user.id)?;
    let emoji = req.emoji.trim();
    if emoji.is_empty() || emoji.chars().count() > 10 || emoji.chars().any(|c| c.is_ascii_alphabetic() || c == '<') {
        return Err(err(StatusCode::BAD_REQUEST, "Pick an emoji."));
    }
    if db.execute("DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?", params![id, user.id, emoji]).unwrap_or(0) == 0 {
        db.execute("INSERT INTO reactions (message_id, user_id, emoji) VALUES (?, ?, ?)", params![id, user.id, emoji]).ok();
    }
    tell(&app, &db, &board, json!({ "boardId": board, "message": message(&db, id) }));
    Ok("ok".into_response())
}

/// POST /api/boards/{id}/chat/read: you've seen everything up to the newest message.
pub async fn read(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    reader(&db, &board, &user.id)?;
    db.execute(
        "INSERT OR REPLACE INTO chat_reads (board_id, user_id, last_read) VALUES (?1, ?2, (SELECT COALESCE(MAX(id), 0) FROM messages WHERE board_id = ?1))",
        params![board, user.id],
    )
    .ok();
    Ok("ok".into_response())
}

// ---- Permission style, roles, chat on or off ----

#[derive(Deserialize)]
pub struct Options {
    /// "simple" or "roles".
    style: Option<String>,
    roles: Option<Vec<Value>>,
    chat: Option<bool>,
}

/// The roles a board starts with: the same three levels as Simple, so switching changes nothing.
fn starter_roles() -> Vec<Value> {
    vec![
        json!({ "id": "editor", "name": "Editor", "color": "#2580c3", "rules": { "full": true, "chat": "write" } }),
        json!({ "id": "helper", "name": "Helper", "color": "#22c55e", "rules": { "otherBuckets": "see", "comment": true, "status": "own", "chat": "write" } }),
        json!({ "id": "viewer", "name": "Viewer", "color": "#94a3b8", "rules": { "otherBuckets": "see", "chat": "read" } }),
    ]
}

/// POST /api/boards/{id}/options: the owner (or an admin) picks the permission style, edits roles, or turns the chat on or off.
pub async fn options(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>, Json(req): Json<Options>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let users = {
        let mut db = app.db.lock().unwrap();
        let owner = db::board_owner(&db, &board).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "No such board"))?;
        if owner != user.id && !user.is_admin {
            return Err(err(StatusCode::FORBIDDEN, "Only the board's owner can change that."));
        }
        let tx = db.transaction().map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
        tx.execute("INSERT OR IGNORE INTO board_opts (board_id) VALUES (?)", [&board]).ok();
        if let Some(on) = req.chat {
            tx.execute("UPDATE board_opts SET chat = ? WHERE board_id = ?", params![on as i64, board]).ok();
        }
        if let Some(list) = req.roles {
            let mut ids = std::collections::BTreeSet::new();
            let ok = list.len() <= 30
                && list.iter().all(|r| {
                    let id = r["id"].as_str().unwrap_or("");
                    !id.is_empty() && id.len() <= 40 && ids.insert(id.to_string()) && r["name"].as_str().is_some_and(|n| !n.trim().is_empty() && n.len() <= 60) && r["rules"].is_object()
                });
            if !ok {
                return Err(err(StatusCode::BAD_REQUEST, "Every role needs a name (30 roles at most)."));
            }
            // People (and teams, and an open board) whose role was deleted fall back to View only.
            for m in db::members(&tx, &board).unwrap_or_default() {
                if m.role.strip_prefix("r:").is_some_and(|id| !ids.contains(id)) {
                    tx.execute("UPDATE members SET role = 'view' WHERE board_id = ? AND user_id = ?", params![board, m.user_id]).ok();
                }
            }
            for (table, col) in [("board_teams", "role"), ("board_opts", "open")] {
                let gone: Vec<String> = tx
                    .prepare(&format!("SELECT {col} FROM {table} WHERE board_id = ? AND {col} LIKE 'r:%'"))
                    .and_then(|mut st| st.query_map([&board], |r| r.get(0))?.collect())
                    .unwrap_or_default();
                for role in gone.iter().filter(|r| !ids.contains(&r[2..])) {
                    tx.execute(&format!("UPDATE {table} SET {col} = 'view' WHERE board_id = ? AND {col} = ?"), params![board, role]).ok();
                }
            }
            tx.execute("UPDATE board_opts SET roles = ? WHERE board_id = ?", params![Value::Array(list).to_string(), board]).ok();
        }
        if let Some(style) = req.style {
            let was: String = tx.query_row("SELECT style FROM board_opts WHERE board_id = ?", [&board], |r| r.get(0)).unwrap_or_default();
            if style == "roles" && was != "roles" {
                // Start with the three usual ones, next to any made before.
                let mut roles = access::roles(&tx, &board);
                for r in starter_roles() {
                    let id = r["id"].clone();
                    roles.retain(|x| x["id"] != id);
                    roles.push(r);
                }
                tx.execute("UPDATE board_opts SET roles = ? WHERE board_id = ?", params![Value::Array(roles).to_string(), board]).ok();
                for (from, to) in [("member", "r:editor"), ("check", "r:helper"), ("view", "r:viewer")] {
                    for (table, col) in ROLE_COLUMNS {
                        tx.execute(&format!("UPDATE {table} SET {col} = ? WHERE board_id = ? AND {col} = ?"), params![to, board, from]).ok();
                    }
                }
            } else if style == "simple" && was == "roles" {
                let roles = access::roles(&tx, &board);
                // Never more than they had. A hidden bucket has no simple level, so that is refused while someone has such a role.
                for (table, col) in ROLE_COLUMNS {
                    for r in &roles {
                        let role = format!("r:{}", r["id"].as_str().unwrap_or(""));
                        let a = access::of_role(&roles, &role);
                        if hides(&a) {
                            let n: i64 = tx.query_row(&format!("SELECT COUNT(*) FROM {table} WHERE board_id = ? AND {col} = ?"), params![board, role], |r| r.get(0)).unwrap_or(0);
                            if n > 0 {
                                return Err(err(StatusCode::CONFLICT, &format!("Simple shows everyone every bucket, and the role “{}” hides some. Give those people (or teams) another role first.", r["name"].as_str().unwrap_or(""))));
                            }
                        }
                        let to = if a.edit {
                            "member"
                        } else if a.rules["comment"] == true && matches!(a.rules["status"].as_str(), Some("own" | "any")) && a.chat == "write" {
                            "check"
                        } else {
                            "view"
                        };
                        tx.execute(&format!("UPDATE {table} SET {col} = ? WHERE board_id = ? AND {col} = ?"), params![to, board, role]).ok();
                    }
                }
            }
            if matches!(style.as_str(), "simple" | "roles") {
                tx.execute("UPDATE board_opts SET style = ? WHERE board_id = ?", params![style, board]).ok();
            }
        }
        // Someone in two teams may now be better off through the other one.
        let mut users = crate::teams::sync_board(&tx, &board);
        users.extend(db::member_ids(&tx, &board).unwrap_or_default());
        tx.commit().map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
        users
    };
    app.send(Event { users, kind: "reload", from: String::new(), json: "{}".into() });
    Ok("ok".into_response())
}

/// Where a board's roles are kept: its people, invitations, teams, and the role for joining an open board.
const ROLE_COLUMNS: [(&str, &str); 4] = [("members", "role"), ("invites", "role"), ("board_teams", "role"), ("board_opts", "open")];

/// A role that hides at least one bucket.
fn hides(a: &access::Access) -> bool {
    !a.edit && (a.rules["otherBuckets"] == "hidden" || a.rules["buckets"].as_object().is_some_and(|b| b.values().any(|v| v == "hidden")))
}
