//! Access keys and the API other apps use (`/api/v1`).
//!
//! Someone makes a key for an app (or an AI helper) and picks exactly what it may reach: which boards
//! (or all of theirs), which buckets on each, and what it may do there, one permission at a time.
//! A key never reaches more than the person who made it: every request is checked against their own
//! access on the board as it is now, and their changes go through the same rules as the app's (sync.rs).
//!
//! Keys are sent as `Authorization: Bearer zmk_…`. Only a hash is kept. Cookies are never read here,
//! so another site can't use someone's sign-in through these routes. Every request is logged on the key.

use crate::{access, auth, db, err, now, random_hex, sha256_hex, sync, App, ApiError, ApiResult};
use axum::{
    extract::{Path, Query, Request, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Extension, Json,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
};

/// What a key may do on a board. Reading and changing are separate: a feedback key can add cards
/// without seeing any.
pub const PERMS: [&str; 11] = [
    "board.read",
    "cards.read",
    "comments.read",
    "cards.create",
    "cards.edit",
    "cards.assign",
    "cards.move",
    "cards.complete",
    "comments.write",
    "cards.archive",
    "cards.delete",
];
/// Requests one key may make in a minute.
const PER_MINUTE: u32 = 120;
/// Log lines kept per key.
const LOG_KEEP: i64 = 500;

pub fn migrate(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS api_keys (
           id TEXT PRIMARY KEY,
           user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           name TEXT NOT NULL,
           hash TEXT NOT NULL UNIQUE,
           hint TEXT NOT NULL,
           grants TEXT NOT NULL,
           origins TEXT NOT NULL DEFAULT '[]',
           created INTEGER NOT NULL,
           expires INTEGER,
           last_used INTEGER,
           disabled INTEGER NOT NULL DEFAULT 0
         );
         CREATE INDEX IF NOT EXISTS api_keys_by_user ON api_keys(user_id);
         CREATE TABLE IF NOT EXISTS api_log (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           key_id TEXT NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
           at INTEGER NOT NULL,
           method TEXT NOT NULL,
           path TEXT NOT NULL,
           status INTEGER NOT NULL,
           origin TEXT
         );
         CREATE INDEX IF NOT EXISTS api_log_by_key ON api_log(key_id, id);",
    )
}

/// Who may make keys on this server: "off", "admins" (the default) or "everyone".
pub fn policy(db: &Connection) -> String {
    db::meta(db, "apiKeys").filter(|p| ["off", "admins", "everyone"].contains(&p.as_str())).unwrap_or_else(|| "admins".into())
}

fn may_have_keys(db: &Connection, user: &db::User) -> bool {
    match policy(db).as_str() {
        "everyone" => true,
        "admins" => user.is_admin,
        _ => false,
    }
}

/// One board (or "*": every board its maker is on, now and later).
#[derive(Clone, Debug)]
pub struct Grant {
    pub board: String,
    /// None: every bucket.
    pub buckets: Option<Vec<String>>,
    pub perms: Vec<String>,
}

#[derive(Clone)]
pub struct Key {
    pub id: String,
    pub name: String,
    pub user: db::User,
    pub grants: Vec<Grant>,
}

fn grants_of(v: &Value) -> Vec<Grant> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|g| {
            let strs = |x: &Value| x.as_array().map(|a| a.iter().filter_map(|s| s.as_str().map(str::to_string)).collect::<Vec<_>>());
            Some(Grant { board: g["board"].as_str()?.to_string(), buckets: strs(&g["buckets"]), perms: strs(&g["permissions"]).unwrap_or_default() })
        })
        .collect()
}

fn grants_json(gs: &[Grant]) -> Value {
    json!(gs.iter().map(|g| json!({ "board": g.board, "buckets": g.buckets, "permissions": g.perms })).collect::<Vec<_>>())
}

impl Key {
    /// The key's grant for a board the maker is still on.
    fn grant(&self, db: &Connection, board: &str) -> Option<(Grant, access::Access)> {
        let a = access::of(db, board, &self.user.id)?;
        let g = self.grants.iter().find(|g| g.board == board).or_else(|| self.grants.iter().find(|g| g.board == "*"))?;
        Some((g.clone(), a))
    }
    /// The boards this key reaches.
    fn boards(&self, db: &Connection) -> Vec<String> {
        let mine = sync::boards_of(db, &self.user.id);
        if self.grants.iter().any(|g| g.board == "*") {
            return mine;
        }
        mine.into_iter().filter(|b| self.grants.iter().any(|g| &g.board == b)).collect()
    }
}

fn reaches(g: &Grant, a: &access::Access, list: Option<&str>) -> bool {
    a.sees(list) && g.buckets.as_ref().is_none_or(|bs| list.is_some_and(|l| bs.iter().any(|b| b == l)))
}

fn denied(msg: &str) -> ApiError {
    err(StatusCode::FORBIDDEN, msg)
}

fn missing(perm: &str) -> ApiError {
    denied(&format!("This key doesn't have the {perm} permission here."))
}

fn rate_ok(key: &str) -> bool {
    static SEEN: OnceLock<Mutex<HashMap<String, (i64, u32)>>> = OnceLock::new();
    let mut m = SEEN.get_or_init(Default::default).lock().unwrap();
    let minute = now() / 60;
    let e = m.entry(key.to_string()).or_insert((minute, 0));
    if e.0 != minute {
        *e = (minute, 0);
    }
    e.1 += 1;
    e.1 <= PER_MINUTE
}

fn origin_allowed(origins: &Value, origin: &str) -> bool {
    origins.as_array().into_iter().flatten().any(|o| o == "*" || o.as_str().is_some_and(|o| o.eq_ignore_ascii_case(origin)))
}

/// Answers a browser asking whether it may send a request here. The key itself is checked on the request.
pub fn preflight() -> Response {
    (
        StatusCode::NO_CONTENT,
        [
            (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*"),
            (header::ACCESS_CONTROL_ALLOW_METHODS, "GET, POST, PATCH, DELETE, OPTIONS"),
            (header::ACCESS_CONTROL_ALLOW_HEADERS, "authorization, content-type"),
            (header::ACCESS_CONTROL_MAX_AGE, "86400"),
        ],
    )
        .into_response()
}

/// id, maker, name, grants, websites, expiry, turned off.
type KeyRow = (String, String, String, String, String, Option<i64>, bool);

/// Every /api/v1 request: find the key, check it, run the request, log it.
pub async fn gate(State(app): State<App>, mut req: Request, next: Next) -> Response {
    if req.method() == Method::OPTIONS {
        return preflight();
    }
    let origin = req.headers().get(header::ORIGIN).and_then(|v| v.to_str().ok()).map(str::to_string);
    let refuse = |status: StatusCode, msg: &str| {
        let mut r = err(status, msg).into_response();
        if let Some(o) = origin.as_deref().and_then(|o| HeaderValue::from_str(o).ok()) {
            r.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, o);
        }
        r
    };
    let secret = req.headers().get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).map(|s| s.trim().to_string());
    let Some(secret) = secret.filter(|s| s.starts_with("zmk_")) else {
        return refuse(StatusCode::UNAUTHORIZED, "Send an access key: Authorization: Bearer zmk_…");
    };
    let found = {
        let db = app.db.lock().unwrap();
        let row: Option<KeyRow> = db
            .query_row(
                "SELECT id, user_id, name, grants, origins, expires, disabled FROM api_keys WHERE hash = ?",
                [sha256_hex(&secret)],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get::<_, i64>(6)? != 0)),
            )
            .optional()
            .ok()
            .flatten();
        match row {
            None => Err((StatusCode::UNAUTHORIZED, "That access key isn't right, or it was deleted.")),
            Some((.., Some(exp), _)) if exp <= now() => Err((StatusCode::UNAUTHORIZED, "That access key has expired.")),
            Some((.., true)) => Err((StatusCode::UNAUTHORIZED, "That access key is turned off.")),
            Some((id, user_id, name, grants, origins, ..)) => match db::user_by_id(&db, &user_id).ok().flatten() {
                Some(user) if user.disabled => Err((StatusCode::UNAUTHORIZED, "The account this key belongs to is turned off.")),
                Some(user) if !may_have_keys(&db, &user) => Err((StatusCode::UNAUTHORIZED, "Access keys are turned off on this server for this account.")),
                Some(user) => {
                    let origins: Value = serde_json::from_str(&origins).unwrap_or(json!([]));
                    match origin.as_deref() {
                        // A web page: only the sites the key was made for.
                        Some(o) if !origin_allowed(&origins, o) => {
                            // Logged on the key: someone tried it from a site it isn't for.
                            db.execute(
                                "INSERT INTO api_log (key_id, at, method, path, status, origin) VALUES (?, ?, ?, ?, 403, ?)",
                                params![id, now(), req.method().to_string(), req.uri().path().chars().take(300).collect::<String>(), o],
                            )
                            .ok();
                            Err((StatusCode::FORBIDDEN, "This key can't be used from this website."))
                        }
                        _ => Ok((Key { id, name, user, grants: grants_of(&serde_json::from_str(&grants).unwrap_or(json!([]))) }, origins)),
                    }
                }
                None => Err((StatusCode::UNAUTHORIZED, "That access key isn't right, or it was deleted.")),
            },
        }
    };
    let (key, _) = match found {
        Ok(k) => k,
        Err((status, msg)) => return refuse(status, msg),
    };
    let (method, path) = (req.method().to_string(), req.uri().path().to_string());
    let mut res = if rate_ok(&key.id) {
        req.extensions_mut().insert(key.clone());
        next.run(req).await
    } else {
        err(StatusCode::TOO_MANY_REQUESTS, "Too many requests: this key can make 120 a minute.").into_response()
    };
    if let Some(o) = origin.as_deref().and_then(|o| HeaderValue::from_str(o).ok()) {
        res.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, o);
        res.headers_mut().insert(header::VARY, HeaderValue::from_static("Origin"));
    }
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    {
        let db = app.db.lock().unwrap();
        let t = now();
        db.execute("UPDATE api_keys SET last_used = ? WHERE id = ?", params![t, key.id]).ok();
        db.execute(
            "INSERT INTO api_log (key_id, at, method, path, status, origin) VALUES (?, ?, ?, ?, ?, ?)",
            params![key.id, t, method, path.chars().take(300).collect::<String>(), res.status().as_u16(), origin],
        )
        .ok();
        db.execute("DELETE FROM api_log WHERE key_id = ?1 AND id <= (SELECT id FROM api_log WHERE key_id = ?1 ORDER BY id DESC LIMIT 1 OFFSET ?2)", params![key.id, LOG_KEEP]).ok();
    }
    res
}

// ---------- reading ----------

fn row_data(db: &Connection, table: &str, id: &str) -> Option<(String, Value)> {
    let (board, data): (String, String) = db.query_row(&format!("SELECT board_id, data FROM {table} WHERE id = ?"), [id], |r| Ok((r.get(0)?, r.get(1)?))).optional().ok().flatten()?;
    Some((board, serde_json::from_str(&data).ok()?))
}

fn board_doc(db: &Connection, board: &str) -> Value {
    db.query_row("SELECT data FROM boards WHERE id = ?", [board], |r| r.get::<_, String>(0)).ok().and_then(|d| serde_json::from_str(&d).ok()).unwrap_or(Value::Null)
}

/// The board's buckets this key reaches, in order.
fn buckets(db: &Connection, board: &str, g: &Grant, a: &access::Access) -> Vec<Value> {
    let mut st = db.prepare("SELECT data FROM lists WHERE board_id = ?").unwrap();
    let mut out: Vec<Value> = st
        .query_map([board], |r| r.get::<_, String>(0))
        .unwrap()
        .flatten()
        .filter_map(|d| serde_json::from_str::<Value>(&d).ok())
        .filter(|l| l["archived"] != true && reaches(g, a, l["id"].as_str()))
        .collect();
    out.sort_by(|x, y| x["order"].as_f64().unwrap_or(0.0).total_cmp(&y["order"].as_f64().unwrap_or(0.0)));
    out.iter().map(|l| json!({ "id": l["id"], "title": l["title"] })).collect()
}

/// A card as an app sees it: names instead of ids where it helps, comments only with comments.read.
fn card_view(db: &Connection, c: &Value, g: &Grant) -> Value {
    let b = board_doc(db, c["boardId"].as_str().unwrap_or(""));
    let label = |id: &Value| b["labels"].as_array().into_iter().flatten().find(|l| l["id"] == *id).map(|l| l["name"].clone());
    let bucket = row_data(db, "lists", c["listId"].as_str().unwrap_or("")).map(|(_, l)| l["title"].clone()).unwrap_or(Value::Null);
    let mut o = Map::new();
    for k in ["id", "boardId", "title", "description", "priority", "progress", "startDate", "dueDate", "startTime", "dueTime", "assignees", "fields", "estimate", "effort", "archived", "createdAt", "updatedAt", "completedAt"] {
        if let Some(v) = c.get(k) {
            o.insert(k.into(), v.clone());
        }
    }
    o.insert("bucket".into(), json!({ "id": c["listId"], "title": bucket }));
    o.insert("labels".into(), json!(c["labelIds"].as_array().into_iter().flatten().filter_map(|id| label(id).map(|n| json!({ "id": id, "name": n }))).collect::<Vec<_>>()));
    o.insert(
        "checklist".into(),
        json!(c["checklist"].as_array().into_iter().flatten().map(|i| json!({ "id": i["id"], "text": i["text"], "done": i["done"] == true })).collect::<Vec<_>>()),
    );
    // Files: their names and sizes. Links (not stored here) keep their address.
    o.insert(
        "attachments".into(),
        json!(c["attachments"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|a| if a["stored"] == true { json!({ "name": a["name"], "size": a["size"] }) } else { json!({ "name": a["name"], "url": a["url"] }) })
            .collect::<Vec<_>>()),
    );
    if g.perms.iter().any(|p| p == "comments.read") {
        o.insert(
            "comments".into(),
            json!(c["comments"].as_array().into_iter().flatten().map(|m| json!({ "id": m["id"], "author": m["author"], "text": m["text"], "createdAt": m["createdAt"] })).collect::<Vec<_>>()),
        );
    }
    Value::Object(o)
}

fn need(g: &Grant, perm: &str) -> Result<(), ApiError> {
    if g.perms.iter().any(|p| p == perm) { Ok(()) } else { Err(missing(perm)) }
}

/// GET /api/v1: this key, and what it may reach.
pub async fn me(State(app): State<App>, Extension(key): Extension<Key>) -> ApiResult {
    let db = app.db.lock().unwrap();
    let boards: Vec<Value> = key
        .boards(&db)
        .iter()
        .filter_map(|b| {
            let (g, a) = key.grant(&db, b)?;
            Some(json!({ "id": b, "title": board_doc(&db, b)["title"], "permissions": g.perms, "buckets": buckets(&db, b, &g, &a) }))
        })
        .collect();
    Ok(Json(json!({ "key": { "id": key.id, "name": key.name }, "person": key.user.display_name, "boards": boards, "allPermissions": PERMS })).into_response())
}

/// GET /api/v1/boards/{id}: the board's buckets, labels, custom fields and people.
pub async fn board(State(app): State<App>, Extension(key): Extension<Key>, Path(board): Path<String>) -> ApiResult {
    let db = app.db.lock().unwrap();
    let (g, a) = key.grant(&db, &board).ok_or_else(|| err(StatusCode::NOT_FOUND, "This key doesn't reach that board."))?;
    need(&g, "board.read")?;
    let b = board_doc(&db, &board);
    let people: Vec<String> = db::members(&db, &board).unwrap_or_default().into_iter().map(|m| m.display_name).collect();
    Ok(Json(json!({
        "id": board, "title": b["title"], "description": b["description"], "buckets": buckets(&db, &board, &g, &a),
        "labels": b["labels"].as_array().into_iter().flatten().map(|l| json!({ "id": l["id"], "name": l["name"], "color": l["color"] })).collect::<Vec<_>>(),
        "fields": b["fields"].as_array().into_iter().flatten().map(|f| json!({ "id": f["id"], "name": f["name"], "type": f["type"], "options": f["options"] })).collect::<Vec<_>>(),
        "people": people, "permissions": g.perms
    }))
    .into_response())
}

#[derive(Deserialize)]
pub struct CardQuery {
    bucket: Option<String>,
    q: Option<String>,
    #[serde(default)]
    archived: bool,
    done: Option<bool>,
}

/// GET /api/v1/boards/{id}/cards?bucket=&q=&done=&archived=
pub async fn cards(State(app): State<App>, Extension(key): Extension<Key>, Path(board): Path<String>, Query(q): Query<CardQuery>) -> ApiResult {
    let db = app.db.lock().unwrap();
    let (g, a) = key.grant(&db, &board).ok_or_else(|| err(StatusCode::NOT_FOUND, "This key doesn't reach that board."))?;
    need(&g, "cards.read")?;
    let words = q.q.as_deref().map(str::to_lowercase).filter(|w| !w.is_empty());
    let mut st = db.prepare("SELECT data FROM cards WHERE board_id = ?").unwrap();
    let mut list: Vec<Value> = st
        .query_map([&board], |r| r.get::<_, String>(0))
        .unwrap()
        .flatten()
        .filter_map(|d| serde_json::from_str::<Value>(&d).ok())
        .filter(|c| reaches(&g, &a, c["listId"].as_str()))
        .filter(|c| (c["archived"] == true) == q.archived)
        .filter(|c| q.bucket.as_ref().is_none_or(|b| c["listId"] == b.as_str()))
        .filter(|c| q.done.is_none_or(|d| (c["progress"] == "completed") == d))
        .filter(|c| words.as_ref().is_none_or(|w| c["title"].as_str().unwrap_or("").to_lowercase().contains(w) || c["description"].as_str().unwrap_or("").to_lowercase().contains(w)))
        .collect();
    list.sort_by(|x, y| x["order"].as_f64().unwrap_or(0.0).total_cmp(&y["order"].as_f64().unwrap_or(0.0)));
    let out: Vec<Value> = list.iter().take(500).map(|c| card_view(&db, c, &g)).collect();
    Ok(Json(json!({ "cards": out, "more": list.len() > 500 })).into_response())
}

/// The card and the key's grant for it, if the key reaches it.
fn reach_card(db: &Connection, key: &Key, id: &str) -> Result<(Value, Grant), ApiError> {
    let nf = || err(StatusCode::NOT_FOUND, "This key doesn't reach that card.");
    let (board, c) = row_data(db, "cards", id).ok_or_else(nf)?;
    let (g, a) = key.grant(db, &board).ok_or_else(nf)?;
    if !reaches(&g, &a, c["listId"].as_str()) {
        return Err(nf());
    }
    Ok((c, g))
}

/// GET /api/v1/cards/{id}
pub async fn card(State(app): State<App>, Extension(key): Extension<Key>, Path(id): Path<String>) -> ApiResult {
    let db = app.db.lock().unwrap();
    let (c, g) = reach_card(&db, &key, &id)?;
    need(&g, "cards.read")?;
    Ok(Json(card_view(&db, &c, &g)).into_response())
}

// ---------- changing ----------

/// Saves the card as the key's maker, through the app's own rules. Says why if it wasn't kept.
fn save(app: &App, key: &Key, cards: Vec<Value>, delete: Vec<String>) -> Result<(), ApiError> {
    let req = sync::SyncReq { client: format!("api:{}", key.id), upserts: sync::Kinds { cards, ..Default::default() }, deletes: sync::IdKinds { cards: delete, ..Default::default() }, user: None };
    let rejected = sync::apply(app, &key.user, req)?;
    // "Only some of that change": what was kept is saved, and the answer shows it.
    match rejected.iter().find(|r| r["reason"] != "only some of that change is yours to make") {
        Some(r) => Err(denied(&format!("Not saved: {}.", r["reason"].as_str().unwrap_or("not allowed")))),
        None => Ok(()),
    }
}

fn after(app: &App, key: &Key, id: &str) -> Response {
    let db = app.db.lock().unwrap();
    match reach_card(&db, key, id) {
        Ok((c, g)) if g.perms.iter().any(|p| p == "cards.read") => Json(json!({ "ok": true, "card": card_view(&db, &c, &g) })).into_response(),
        _ => Json(json!({ "ok": true, "card": { "id": id } })).into_response(),
    }
}

fn text(v: &Value, k: &str, max: usize) -> Option<String> {
    v[k].as_str().map(|s| s.trim().chars().take(max).collect())
}

fn date(v: &Value, k: &str) -> Result<Option<Value>, ApiError> {
    match &v[k] {
        Value::Null => Ok(Some(Value::Null)),
        Value::String(s) if s.len() == 10 && s.as_bytes()[4] == b'-' && s.as_bytes()[7] == b'-' && s.chars().filter(char::is_ascii_digit).count() == 8 => Ok(Some(json!(s))),
        _ => Err(err(StatusCode::BAD_REQUEST, &format!("{k} needs a date like 2026-12-31, or null."))),
    }
}

/// Labels by id or name (any case); a name the board doesn't have is an error.
fn label_ids(b: &Value, v: &Value) -> Result<Vec<Value>, ApiError> {
    let labels = b["labels"].as_array().cloned().unwrap_or_default();
    v.as_array()
        .ok_or_else(|| err(StatusCode::BAD_REQUEST, "labels needs a list."))?
        .iter()
        .map(|x| {
            let s = x.as_str().unwrap_or("");
            labels.iter().find(|l| l["id"] == s || l["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(s))).map(|l| l["id"].clone()).ok_or_else(|| err(StatusCode::BAD_REQUEST, &format!("The board has no label \u{201c}{s}\u{201d}.")))
        })
        .collect()
}

fn people(db: &Connection, board: &str, v: &Value) -> Result<Vec<String>, ApiError> {
    let members: Vec<String> = db::members(db, board).unwrap_or_default().into_iter().map(|m| m.display_name).collect();
    v.as_array()
        .ok_or_else(|| err(StatusCode::BAD_REQUEST, "assignees needs a list of names."))?
        .iter()
        .map(|x| {
            let s = x.as_str().unwrap_or("");
            members.iter().find(|m| m.eq_ignore_ascii_case(s)).cloned().ok_or_else(|| err(StatusCode::BAD_REQUEST, &format!("\u{201c}{s}\u{201d} isn't on this board.")))
        })
        .collect()
}

const PRIORITIES: [&str; 4] = ["low", "medium", "high", "urgent"];
const PROGRESS: [&str; 3] = ["notStarted", "inProgress", "completed"];

fn by(key: &Key) -> String {
    format!("{} ({})", key.user.display_name, key.name)
}

/// The card's details from a request, for a new card or a change. Checks each permission it needs.
fn apply_details(db: &Connection, key: &Key, g: &Grant, board: &str, c: &mut Value, req: &Value, ms: i64) -> Result<(), ApiError> {
    let b = board_doc(db, board);
    let has = |k: &str| req.get(k).is_some();
    let log = |c: &mut Value, kind: &str, from: Value, to: Value| {
        if let Some(a) = c["activity"].as_array_mut() {
            a.push(json!({ "at": ms, "kind": kind, "from": from, "to": to, "by": by(key) }));
        }
    };
    if ["title", "description", "priority", "startDate", "dueDate", "labels", "checklist", "addChecklist"].iter().any(|k| has(k)) {
        need(g, "cards.edit")?;
    }
    if let Some(t) = text(req, "title", 200) {
        if t.is_empty() {
            return Err(err(StatusCode::BAD_REQUEST, "title can't be empty."));
        }
        if c["title"] != t.as_str() && c["title"].is_string() {
            log(c, "renamed", c["title"].clone(), json!(t));
        }
        c["title"] = json!(t);
    }
    if let Some(d) = text(req, "description", 20_000) {
        c["description"] = json!(d);
    }
    if has("priority") {
        let p = req["priority"].as_str().filter(|p| PRIORITIES.contains(p)).ok_or_else(|| err(StatusCode::BAD_REQUEST, "priority is low, medium, high or urgent."))?;
        if c["priority"] != p && c["priority"].is_string() {
            log(c, "priority", c["priority"].clone(), json!(p));
        }
        c["priority"] = json!(p);
    }
    for k in ["startDate", "dueDate"] {
        if has(k) {
            c[k] = date(req, k)?.unwrap_or(Value::Null);
        }
    }
    if has("labels") {
        c["labelIds"] = json!(label_ids(&b, &req["labels"])?);
    }
    if has("checklist") {
        let items = req["checklist"].as_array().ok_or_else(|| err(StatusCode::BAD_REQUEST, "checklist needs a list."))?;
        c["checklist"] = json!(items
            .iter()
            .take(200)
            .map(|i| {
                let t = i.as_str().or(i["text"].as_str()).unwrap_or("").chars().take(500).collect::<String>();
                json!({ "id": i["id"].as_str().map(str::to_string).unwrap_or_else(|| random_hex(8)), "text": t, "done": i["done"] == true })
            })
            .collect::<Vec<_>>());
    }
    if let Some(add) = req["addChecklist"].as_array() {
        if !c["checklist"].is_array() {
            c["checklist"] = json!([]);
        }
        let list = c["checklist"].as_array_mut().unwrap();
        for t in add.iter().filter_map(|t| t.as_str()).take(200) {
            list.push(json!({ "id": random_hex(8), "text": t.chars().take(500).collect::<String>(), "done": false }));
        }
    }
    if has("assignees") {
        need(g, "cards.assign")?;
        c["assignees"] = json!(people(db, board, &req["assignees"])?);
    }
    if has("progress") || has("check") {
        need(g, "cards.complete")?;
    }
    if has("progress") {
        let p = req["progress"].as_str().filter(|p| PROGRESS.contains(p)).ok_or_else(|| err(StatusCode::BAD_REQUEST, "progress is notStarted, inProgress or completed."))?;
        if c["progress"] != p && c["progress"].is_string() {
            log(c, "progress", c["progress"].clone(), json!(p));
        }
        c["completedAt"] = if p == "completed" { c["completedAt"].as_i64().map(|x| json!(x)).unwrap_or(json!(ms)) } else { Value::Null };
        c["progress"] = json!(p);
    }
    if let Some(ticks) = req["check"].as_object() {
        for item in c["checklist"].as_array_mut().into_iter().flatten() {
            if let Some(done) = item["id"].as_str().and_then(|id| ticks.get(id)).and_then(Value::as_bool) {
                item["done"] = json!(done);
            }
        }
    }
    Ok(())
}

/// A bucket on the board, by id or title, that the key reaches.
fn pick_bucket(db: &Connection, board: &str, g: &Grant, a: &access::Access, want: Option<&str>) -> Result<String, ApiError> {
    let all = buckets(db, board, g, a);
    let found = match want {
        Some(w) => all.iter().find(|l| l["id"] == w || l["title"].as_str().is_some_and(|t| t.eq_ignore_ascii_case(w))),
        None => all.first(),
    };
    found.and_then(|l| l["id"].as_str().map(str::to_string)).ok_or_else(|| err(StatusCode::BAD_REQUEST, "This key doesn't reach that bucket."))
}

/// POST /api/v1/boards/{id}/cards: a new card.
pub async fn create(State(app): State<App>, Extension(key): Extension<Key>, Path(board): Path<String>, Json(req): Json<Value>) -> ApiResult {
    let id = format!("api-{}", random_hex(8));
    let card = {
        let db = app.db.lock().unwrap();
        let (g, a) = key.grant(&db, &board).ok_or_else(|| err(StatusCode::NOT_FOUND, "This key doesn't reach that board."))?;
        need(&g, "cards.create")?;
        let title = text(&req, "title", 200).filter(|t| !t.is_empty()).ok_or_else(|| err(StatusCode::BAD_REQUEST, "A new card needs a title."))?;
        let list = pick_bucket(&db, &board, &g, &a, req["bucket"].as_str())?;
        let ms = now() * 1000;
        // New cards go on top of their bucket.
        let mut st = db.prepare("SELECT data FROM cards WHERE board_id = ?").unwrap();
        let top = st.query_map([&board], |r| r.get::<_, String>(0)).unwrap().flatten().filter_map(|d| serde_json::from_str::<Value>(&d).ok()).filter(|c| c["listId"] == list.as_str()).filter_map(|c| c["order"].as_f64()).fold(0.0, f64::min);
        let mut c = json!({
            "id": id, "boardId": board, "listId": list, "title": title, "description": "", "labelIds": [], "priority": "medium", "progress": "notStarted",
            "startDate": null, "dueDate": null, "checklist": [], "attachments": [], "comments": [], "assignees": [], "links": [], "recurrence": null,
            "cover": null, "coverImage": null, "coverSize": "strip", "activity": [{ "at": ms, "kind": "created", "by": by(&key) }], "time": [], "estimate": null,
            "reminder": null, "fields": {}, "order": top - 1.0, "archived": false, "createdAt": ms, "updatedAt": ms, "completedAt": null
        });
        // Creating a card can set its details; ticking and assigning still need their own permissions.
        let mut g2 = g.clone();
        g2.perms.push("cards.edit".into());
        let mut rest = req.clone();
        rest.as_object_mut().map(|o| o.remove("title"));
        apply_details(&db, &key, &g2, &board, &mut c, &rest, ms)?;
        c
    };
    save(&app, &key, vec![card], vec![])?;
    Ok((StatusCode::CREATED, after(&app, &key, &id)).into_response())
}

/// PATCH /api/v1/cards/{id}: change a card. Each part needs its permission; nothing is saved if one is missing.
pub async fn update(State(app): State<App>, Extension(key): Extension<Key>, Path(id): Path<String>, Json(req): Json<Value>) -> ApiResult {
    let card = {
        let db = app.db.lock().unwrap();
        let (old, g) = reach_card(&db, &key, &id)?;
        let board = old["boardId"].as_str().unwrap_or("").to_string();
        let (_, a) = key.grant(&db, &board).ok_or_else(|| err(StatusCode::NOT_FOUND, "This key doesn't reach that card."))?;
        let ms = now() * 1000;
        let mut c = old.clone();
        if c["activity"].as_array().is_none() {
            c["activity"] = json!([]);
        }
        apply_details(&db, &key, &g, &board, &mut c, &req, ms)?;
        if let Some(want) = req["bucket"].as_str() {
            need(&g, "cards.move")?;
            let to = pick_bucket(&db, &board, &g, &a, Some(want))?;
            if c["listId"] != to.as_str() {
                let from = c["listId"].clone();
                c["activity"].as_array_mut().unwrap().push(json!({ "at": ms, "kind": "moved", "from": from, "to": to, "by": by(&key) }));
                c["listId"] = json!(to);
            }
        }
        if let Some(arch) = req["archived"].as_bool() {
            need(&g, "cards.archive")?;
            if c["archived"] != arch {
                c["activity"].as_array_mut().unwrap().push(json!({ "at": ms, "kind": if arch { "archived" } else { "restored" }, "by": by(&key) }));
                c["archived"] = json!(arch);
            }
        }
        if c == old {
            return Ok(after_locked(&db, &key, &id));
        }
        c["updatedAt"] = json!(ms);
        c
    };
    save(&app, &key, vec![card], vec![])?;
    Ok(after(&app, &key, &id))
}

fn after_locked(db: &Connection, key: &Key, id: &str) -> Response {
    match reach_card(db, key, id) {
        Ok((c, g)) if g.perms.iter().any(|p| p == "cards.read") => Json(json!({ "ok": true, "card": card_view(db, &c, &g) })).into_response(),
        _ => Json(json!({ "ok": true, "card": { "id": id } })).into_response(),
    }
}

/// POST /api/v1/cards/{id}/comments: `{ "text": "…" }`
pub async fn comment(State(app): State<App>, Extension(key): Extension<Key>, Path(id): Path<String>, Json(req): Json<Value>) -> ApiResult {
    let (card, cid) = {
        let db = app.db.lock().unwrap();
        let (mut c, g) = reach_card(&db, &key, &id)?;
        need(&g, "comments.write")?;
        let t = text(&req, "text", 5000).filter(|t| !t.is_empty()).ok_or_else(|| err(StatusCode::BAD_REQUEST, "A comment needs text."))?;
        let cid = random_hex(8);
        let ms = now() * 1000;
        if c["comments"].as_array().is_none() {
            c["comments"] = json!([]);
        }
        c["comments"].as_array_mut().unwrap().push(json!({ "id": cid, "text": t, "createdAt": ms, "author": by(&key) }));
        c["updatedAt"] = json!(ms);
        (c, cid)
    };
    save(&app, &key, vec![card], vec![])?;
    Ok((StatusCode::CREATED, Json(json!({ "ok": true, "comment": { "id": cid } }))).into_response())
}

/// DELETE /api/v1/cards/{id}
pub async fn remove(State(app): State<App>, Extension(key): Extension<Key>, Path(id): Path<String>) -> ApiResult {
    {
        let db = app.db.lock().unwrap();
        let (_, g) = reach_card(&db, &key, &id)?;
        need(&g, "cards.delete")?;
    }
    save(&app, &key, vec![], vec![id])?;
    Ok(Json(json!({ "ok": true })).into_response())
}

// ---------- making and managing keys (signed in, in the app) ----------

fn check_grants(db: &Connection, user: &db::User, v: &Value) -> Result<Vec<Grant>, ApiError> {
    let bad = |m: &str| err(StatusCode::BAD_REQUEST, m);
    let gs = grants_of(v);
    if gs.is_empty() || gs.len() > 200 || v.as_array().map(Vec::len) != Some(gs.len()) {
        return Err(bad("Pick at least one board for the key."));
    }
    let mut seen = vec![];
    for g in &gs {
        if seen.contains(&g.board) {
            return Err(bad("A board is listed twice."));
        }
        seen.push(g.board.clone());
        if g.perms.is_empty() || g.perms.iter().any(|p| !PERMS.contains(&p.as_str())) {
            return Err(bad("Each board needs at least one permission, from the list."));
        }
        if g.board == "*" {
            if g.buckets.is_some() {
                return Err(bad("\u{201c}All my boards\u{201d} can't be limited to buckets."));
            }
            continue;
        }
        if access::of(db, &g.board, &user.id).is_none() {
            return Err(bad("You can only give a key boards you're on."));
        }
        for b in g.buckets.iter().flatten() {
            if row_data(db, "lists", b).is_none_or(|(board, _)| board != g.board) {
                return Err(bad("A bucket isn't on its board."));
            }
        }
    }
    Ok(gs)
}

fn check_origins(v: &Value) -> Result<Vec<String>, ApiError> {
    let list = v.as_array().cloned().unwrap_or_default();
    if list.len() > 20 {
        return Err(err(StatusCode::BAD_REQUEST, "Up to 20 websites."));
    }
    list.iter()
        .map(|o| {
            let s = o.as_str().unwrap_or("").trim().trim_end_matches('/').to_string();
            let host = s.strip_prefix("https://").or_else(|| s.strip_prefix("http://"));
            let ok = s == "*" || host.is_some_and(|h| !h.is_empty() && h.chars().all(|c| c.is_ascii_alphanumeric() || ".-:[]".contains(c)));
            if ok { Ok(s.to_lowercase()) } else { Err(err(StatusCode::BAD_REQUEST, &format!("\u{201c}{s}\u{201d} isn't a website address like https://example.com."))) }
        })
        .collect()
}

fn key_json(db: &Connection, r: &rusqlite::Row) -> rusqlite::Result<Value> {
    let user: String = r.get(1)?;
    let owner = db::user_by_id(db, &user).ok().flatten().map(|u| u.display_name);
    Ok(json!({
        "id": r.get::<_, String>(0)?, "owner": owner, "ownerId": user, "name": r.get::<_, String>(2)?, "hint": r.get::<_, String>(3)?,
        "grants": serde_json::from_str::<Value>(&r.get::<_, String>(4)?).unwrap_or(json!([])),
        "origins": serde_json::from_str::<Value>(&r.get::<_, String>(5)?).unwrap_or(json!([])),
        "created": r.get::<_, i64>(6)?, "expires": r.get::<_, Option<i64>>(7)?, "lastUsed": r.get::<_, Option<i64>>(8)?, "disabled": r.get::<_, i64>(9)? != 0
    }))
}

const KEY_COLS: &str = "id, user_id, name, hint, grants, origins, created, expires, last_used, disabled";

#[derive(Deserialize)]
pub struct ListQuery {
    #[serde(default)]
    all: bool,
}

/// GET /api/keys: your keys (admins: ?all=1 for everyone's), and who may make them.
pub async fn list(State(app): State<App>, headers: HeaderMap, Query(q): Query<ListQuery>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let all = q.all && user.is_admin;
    let sql = format!("SELECT {KEY_COLS} FROM api_keys {} ORDER BY created DESC", if all { "" } else { "WHERE user_id = ?1" });
    let mut st = db.prepare(&sql).unwrap();
    let args: Vec<&dyn rusqlite::ToSql> = if all { vec![] } else { vec![&user.id] };
    let keys: Vec<Value> = st.query_map(args.as_slice(), |r| key_json(&db, r)).unwrap().flatten().collect();
    Ok(Json(json!({ "policy": policy(&db), "canMake": may_have_keys(&db, &user), "keys": keys, "permissions": PERMS })).into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyReq {
    name: Option<String>,
    password: Option<String>,
    grants: Option<Value>,
    origins: Option<Value>,
    /// Days until it stops working; 0 or none: never.
    expires_days: Option<i64>,
    disabled: Option<bool>,
}

fn expiry(days: Option<i64>) -> Result<Option<i64>, ApiError> {
    match days {
        None | Some(0) => Ok(None),
        Some(d) if (1..=3650).contains(&d) => Ok(Some(now() + d * 86_400)),
        _ => Err(err(StatusCode::BAD_REQUEST, "A key can last up to 10 years.")),
    }
}

/// POST /api/keys: a new key. The secret is shown once, in this answer.
pub async fn create_key(State(app): State<App>, headers: HeaderMap, Json(req): Json<KeyReq>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    if !may_have_keys(&app.db.lock().unwrap(), &user) {
        return Err(denied("Access keys are turned off for your account on this server."));
    }
    // Like changing your password: it gives an app your access.
    auth::confirm_password(&app, &user.id, req.password.as_deref().unwrap_or("")).await?;
    let name = req.name.as_deref().unwrap_or("").trim().chars().take(60).collect::<String>();
    if name.is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "Give the key a name, like the app that will use it."));
    }
    let db = app.db.lock().unwrap();
    let grants = check_grants(&db, &user, req.grants.as_ref().unwrap_or(&Value::Null))?;
    let origins = check_origins(req.origins.as_ref().unwrap_or(&json!([])))?;
    let expires = expiry(req.expires_days)?;
    let n: i64 = db.query_row("SELECT COUNT(*) FROM api_keys WHERE user_id = ?", [&user.id], |r| r.get(0)).unwrap_or(0);
    if n >= 50 {
        return Err(err(StatusCode::BAD_REQUEST, "You have 50 keys. Delete one you don't use first."));
    }
    let secret = format!("zmk_{}", random_hex(24));
    let id = random_hex(8);
    db.execute(
        "INSERT INTO api_keys (id, user_id, name, hash, hint, grants, origins, created, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![id, user.id, name, sha256_hex(&secret), &secret[secret.len() - 4..], grants_json(&grants).to_string(), json!(origins).to_string(), now(), expires],
    )
    .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
    let key = db.query_row(&format!("SELECT {KEY_COLS} FROM api_keys WHERE id = ?"), [&id], |r| key_json(&db, r)).map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
    Ok(Json(json!({ "secret": secret, "key": key })).into_response())
}

fn key_owner(db: &Connection, id: &str) -> Option<String> {
    db.query_row("SELECT user_id FROM api_keys WHERE id = ?", [id], |r| r.get(0)).optional().ok().flatten()
}

/// PATCH /api/keys/{id}: rename, turn off or on, or change what it reaches (that needs your password).
/// Admins may turn anyone's key off.
pub async fn update_key(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>, Json(req): Json<KeyReq>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let owner = key_owner(&app.db.lock().unwrap(), &id).ok_or_else(|| err(StatusCode::NOT_FOUND, "No such key."))?;
    let mine = owner == user.id;
    if !mine {
        // An admin can only turn it off.
        let only_off = user.is_admin && req.disabled == Some(true) && req.name.is_none() && req.grants.is_none() && req.origins.is_none() && req.expires_days.is_none();
        if !only_off {
            return Err(err(StatusCode::NOT_FOUND, "No such key."));
        }
    }
    let widens = req.grants.is_some() || req.origins.is_some() || req.expires_days.is_some() || req.disabled == Some(false);
    if widens {
        auth::confirm_password(&app, &user.id, req.password.as_deref().unwrap_or("")).await?;
        if !may_have_keys(&app.db.lock().unwrap(), &user) {
            return Err(denied("Access keys are turned off for your account on this server."));
        }
    }
    let db = app.db.lock().unwrap();
    if let Some(n) = req.name.as_deref().map(|n| n.trim().chars().take(60).collect::<String>()).filter(|n| !n.is_empty()) {
        db.execute("UPDATE api_keys SET name = ? WHERE id = ?", params![n, id]).ok();
    }
    if let Some(g) = &req.grants {
        let g = check_grants(&db, &user, g)?;
        db.execute("UPDATE api_keys SET grants = ? WHERE id = ?", params![grants_json(&g).to_string(), id]).ok();
    }
    if let Some(o) = &req.origins {
        let o = check_origins(o)?;
        db.execute("UPDATE api_keys SET origins = ? WHERE id = ?", params![json!(o).to_string(), id]).ok();
    }
    if req.expires_days.is_some() {
        db.execute("UPDATE api_keys SET expires = ? WHERE id = ?", params![expiry(req.expires_days)?, id]).ok();
    }
    if let Some(d) = req.disabled {
        db.execute("UPDATE api_keys SET disabled = ? WHERE id = ?", params![d as i64, id]).ok();
    }
    let key = db.query_row(&format!("SELECT {KEY_COLS} FROM api_keys WHERE id = ?"), [&id], |r| key_json(&db, r)).map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
    Ok(Json(key).into_response())
}

/// DELETE /api/keys/{id}: yours, or anyone's for an admin.
pub async fn delete_key(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    match key_owner(&db, &id) {
        Some(o) if o == user.id || user.is_admin => {
            db.execute("DELETE FROM api_keys WHERE id = ?", [&id]).ok();
            Ok(Json(json!({ "ok": true })).into_response())
        }
        _ => Err(err(StatusCode::NOT_FOUND, "No such key.")),
    }
}

/// GET /api/keys/{id}/log: what the key did lately.
pub async fn key_log(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    match key_owner(&db, &id) {
        Some(o) if o == user.id || user.is_admin => {
            let mut st = db.prepare("SELECT at, method, path, status, origin FROM api_log WHERE key_id = ? ORDER BY id DESC LIMIT 200").unwrap();
            let rows: Vec<Value> = st
                .query_map([&id], |r| Ok(json!({ "at": r.get::<_, i64>(0)?, "method": r.get::<_, String>(1)?, "path": r.get::<_, String>(2)?, "status": r.get::<_, i64>(3)?, "origin": r.get::<_, Option<String>>(4)? })))
                .unwrap()
                .flatten()
                .collect();
            Ok(Json(json!(rows)).into_response())
        }
        _ => Err(err(StatusCode::NOT_FOUND, "No such key.")),
    }
}

#[derive(Deserialize)]
pub struct PolicyReq {
    policy: String,
}

/// POST /api/admin/api-keys: who may make keys. Turning them off stops every key at once.
pub async fn set_policy(State(app): State<App>, headers: HeaderMap, Json(req): Json<PolicyReq>) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    if !["off", "admins", "everyone"].contains(&req.policy.as_str()) {
        return Err(err(StatusCode::BAD_REQUEST, "off, admins or everyone"));
    }
    db::set_meta(&app.db.lock().unwrap(), "apiKeys", &req.policy);
    Ok(Json(json!({ "policy": req.policy })).into_response())
}
