//! The app's data, per person: the boards they can see (owned or shared), their buckets and cards,
//! and their own settings. Changes arrive as small "ops" (upsert/delete of a board, bucket or card)
//! and go out live to everyone who can see the board.

use crate::{access, auth, db, files, social, err, now, App, ApiError, ApiResult, Event};
use axum::{
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{sse, IntoResponse, Response},
    Json,
};
use futures_util::stream::{self, Stream};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::{collections::{BTreeSet, HashMap}, convert::Infallible};

/// Fields the server owns on a board; whatever the app sends for them is ignored.
const SERVER_FIELDS: [&str; 6] = ["ownerId", "members", "mine", "roles", "style", "chat"];

fn strip_server_fields(mut v: Value) -> Value {
    if let Some(o) = v.as_object_mut() {
        for f in SERVER_FIELDS {
            o.remove(f);
        }
    }
    v
}

/// A board as `user`'s app gets it: its JSON plus owner, members, permission style and what they may do.
fn decorate_board(db: &Connection, id: &str, data: &str, owner: &str, mine: &access::Access) -> Value {
    let mut v: Value = serde_json::from_str(data).unwrap_or_else(|_| json!({ "id": id }));
    let (style, chat): (String, i64) =
        db.query_row("SELECT style, chat FROM board_opts WHERE board_id = ?", [id], |r| Ok((r.get(0)?, r.get(1)?))).unwrap_or_else(|_| ("simple".into(), 0));
    if let Some(o) = v.as_object_mut() {
        o.insert("ownerId".into(), json!(owner));
        o.insert("members".into(), json!(db::members(db, id).unwrap_or_default()));
        o.insert("mine".into(), mine.mine());
        o.insert("chat".into(), json!(chat == 1));
        if style == "roles" {
            o.insert("style".into(), json!(style));
            // What each role may do is for the people who hand them out; everyone sees names and colors.
            let roles = access::roles(db, id);
            let full = mine.owner || mine.invite;
            o.insert("roles".into(), roles.iter().map(|r| if full { r.clone() } else { json!({ "id": r["id"], "name": r["name"], "color": r["color"] }) }).collect());
        }
    }
    v
}

pub fn boards_of(db: &Connection, user: &str) -> Vec<String> {
    let mut st = db.prepare("SELECT board_id FROM members WHERE user_id = ?").unwrap();
    st.query_map([user], |r| r.get(0)).unwrap().flatten().collect()
}

/// Send changes live, to each person only what they can see. Something that moved out of their sight
/// (to another board, or a hidden bucket) goes out as removed.
#[allow(clippy::too_many_arguments)]
pub fn send_ops(app: &App, db: &Connection, client: &str, boards: &[String], lists: &[Value], cards: &[Value], deleted: &Value, audience: &[String]) {
    for user in audience {
        let mut seen: HashMap<String, Option<access::Access>> = HashMap::new();
        let mut of = |b: &str| seen.entry(b.to_string()).or_insert_with(|| access::of(db, b, user)).clone();
        let mut up = json!({ "boards": [], "lists": [], "cards": [] });
        let mut del = deleted.clone();
        for id in boards {
            let Some(a) = of(id) else { continue };
            if let Ok((d, o)) = db.query_row("SELECT data, owner_id FROM boards WHERE id = ?", [id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
                up["boards"].as_array_mut().unwrap().push(decorate_board(db, id, &d, &o, &a));
            }
        }
        for (kind, key, items) in [("lists", "id", lists), ("cards", "listId", cards)] {
            for v in items {
                let ok = of(v["boardId"].as_str().unwrap_or("")).is_some_and(|a| a.sees(v[key].as_str()));
                let (out, item) = if ok { (&mut up, v.clone()) } else { (&mut del, v["id"].clone()) };
                out[kind].as_array_mut().unwrap().push(item);
            }
        }
        app.send(Event { users: vec![user.clone()], kind: "ops", from: client.to_string(), json: json!({ "upserts": up, "deletes": del }).to_string() });
    }
}

fn user_doc(db: &Connection, user: &str) -> Value {
    db.query_row("SELECT data FROM user_docs WHERE user_id = ?", [user], |r| r.get::<_, String>(0))
        .optional()
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| json!({}))
}

/// Everyone's display names, for assigning tasks.
fn directory_names(db: &Connection) -> Vec<String> {
    db::all_users(db).unwrap_or_default().into_iter().filter(|u| !u.disabled).map(|u| u.display_name).collect()
}

/// GET /api/data: everything this person can see, shaped like the app's own data file.
pub async fn data(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let mut boards = Map::new();
    let mut lists = Map::new();
    let mut cards = Map::new();
    for id in boards_of(&db, &user.id) {
        let Some((data, owner)) = db
            .query_row("SELECT data, owner_id FROM boards WHERE id = ?", [&id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .optional()
            .ok()
            .flatten()
        else {
            continue;
        };
        let Some(a) = access::of(&db, &id, &user.id) else { continue };
        boards.insert(id.clone(), decorate_board(&db, &id, &data, &owner, &a));
        for (table, out) in [("lists", &mut lists), ("cards", &mut cards)] {
            let mut st = db.prepare(&format!("SELECT id, data FROM {table} WHERE board_id = ?")).unwrap();
            for row in st.query_map([&id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).unwrap().flatten() {
                if let Ok(v) = serde_json::from_str::<Value>(&row.1) {
                    let list = if table == "lists" { Some(row.0.as_str()) } else { v["listId"].as_str() };
                    if a.sees(list) {
                        out.insert(row.0, v);
                    }
                }
            }
        }
    }
    let doc = user_doc(&db, &user.id);
    let mut settings = doc.get("settings").cloned().unwrap_or_else(|| json!({}));
    // You are your account; the people list is everyone on this server plus any extra names you added.
    let mut people: BTreeSet<String> = directory_names(&db).into_iter().collect();
    if let Some(extra) = settings.get("people").and_then(|p| p.as_array()) {
        people.extend(extra.iter().filter_map(|x| x.as_str().map(str::to_string)));
    }
    if let Some(o) = settings.as_object_mut() {
        o.insert("me".into(), json!(user.display_name));
        o.insert("people".into(), json!(people.into_iter().collect::<Vec<_>>()));
        // Desktop-only features don't apply on a server.
        o.insert("runInBackground".into(), json!(false));
    }
    let out = json!({
        "version": 1,
        "boards": boards,
        "lists": lists,
        "cards": cards,
        "settings": settings,
        "ui": doc.get("ui").cloned().unwrap_or_else(|| json!({})),
        "templates": doc.get("templates").cloned().unwrap_or_else(|| json!([])),
        "boardTemplates": doc.get("boardTemplates").cloned().unwrap_or_else(|| json!([])),
        "savedFilters": doc.get("savedFilters").cloned().unwrap_or_else(|| json!([])),
    });
    Ok(Json(out).into_response())
}

#[derive(Deserialize, Default)]
pub struct Kinds {
    #[serde(default)]
    pub boards: Vec<Value>,
    #[serde(default)]
    pub lists: Vec<Value>,
    #[serde(default)]
    pub cards: Vec<Value>,
}

#[derive(Deserialize, Default)]
pub struct IdKinds {
    #[serde(default)]
    pub boards: Vec<String>,
    #[serde(default)]
    pub lists: Vec<String>,
    #[serde(default)]
    pub cards: Vec<String>,
}

#[derive(Deserialize)]
pub struct SyncReq {
    #[serde(default)]
    pub client: String,
    #[serde(default)]
    pub upserts: Kinds,
    #[serde(default)]
    pub deletes: IdKinds,
    /// Your own settings, view state, templates and saved filters.
    pub user: Option<Value>,
}

fn id_of(v: &Value) -> Option<String> {
    v.get("id").and_then(|x| x.as_str()).filter(|s| !s.is_empty() && s.len() <= 100).map(str::to_string)
}

fn board_of(v: &Value) -> Option<String> {
    v.get("boardId").and_then(|x| x.as_str()).map(str::to_string)
}

/// Everyone may move cards into a bucket, unless its owner picked who (the board's owner always may).
fn approved(db: &Connection, list: &str, user: &str) -> bool {
    db.query_row("SELECT data FROM lists WHERE id = ?", [list], |r| r.get::<_, String>(0))
        .ok()
        .and_then(|d| serde_json::from_str::<Value>(&d).ok())
        .and_then(|v| v["approvers"].as_array().map(|a| a.is_empty() || a.iter().any(|x| x == user)))
        .unwrap_or(true)
}

/// Does `new` add a file this person can't open themselves? Then it isn't kept: knowing a file's address
/// (say, from a board they were taken off) mustn't let someone put it on their own board to get at it.
fn adds_foreign_file(app: &App, db: &Connection, user: &str, old: Option<&str>, new: &str) -> bool {
    let known = old.map(files::upload_dirs).unwrap_or_default();
    files::upload_dirs(new).into_iter().any(|d| !known.contains(&d) && files::upload_exists(app, &d) && !files::may_read(db, user, &d))
}

/// POST /api/sync: apply a batch of changes. Changes this person isn't allowed to make are skipped
/// and listed in `rejected` (the app then reloads to get back in step).
pub async fn sync(State(app): State<App>, headers: HeaderMap, Json(req): Json<SyncReq>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let rejected = apply(&app, &user, req)?;
    Ok(Json(json!({ "ok": true, "rejected": rejected })).into_response())
}

/// Saves a batch of changes as `user`, with the same rules as the app's own (api.rs uses it too).
/// Returns the changes that weren't kept, and why.
pub fn apply(app: &App, user: &db::User, req: SyncReq) -> Result<Vec<Value>, ApiError> {
    let app = app.clone();
    let user = user.clone();
    let t = now();
    let mut rejected: Vec<Value> = vec![];
    let mut touched: BTreeSet<String> = BTreeSet::new(); // boards whose people should hear about this
    let mut audience_extra: BTreeSet<String> = BTreeSet::new(); // members of boards deleted in this batch
    let (mut up_boards, mut up_lists, mut up_cards): (Vec<String>, Vec<Value>, Vec<Value>) = (vec![], vec![], vec![]);
    let mut out_del = json!({ "boards": [], "lists": [], "cards": [] });
    let mut news: Vec<(Option<Value>, Value)> = vec![]; // card changes, for people's inboxes
    let mut reject = |kind: &str, id: &str, why: &str| rejected.push(json!({ "kind": kind, "id": id, "reason": why }));
    {
        let mut db = app.db.lock().unwrap();
        let tx = db.transaction().map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;

        let can_edit = |db: &Connection, board: &str| access::of(db, board, &user.id).is_some_and(|a| a.edit);

        for b in req.upserts.boards {
            let Some(id) = id_of(&b) else { continue };
            let data = strip_server_fields(b).to_string();
            let old: Option<String> = tx.query_row("SELECT data FROM boards WHERE id = ?", [&id], |r| r.get(0)).optional().ok().flatten();
            if adds_foreign_file(&app, &tx, &user.id, old.as_deref(), &data) {
                reject("board", &id, "it uses a file you can't open");
                continue;
            }
            match db::board_owner(&tx, &id).ok().flatten() {
                None => {
                    // A new board: yours.
                    tx.execute("INSERT INTO boards (id, owner_id, data, updated) VALUES (?, ?, ?, ?)", params![id, user.id, data, t]).ok();
                    tx.execute("INSERT OR IGNORE INTO members (board_id, user_id, role, added) VALUES (?, ?, 'owner', ?)", params![id, user.id, t]).ok();
                }
                Some(_) if can_edit(&tx, &id) => {
                    tx.execute("UPDATE boards SET data = ?, updated = ? WHERE id = ?", params![data, t, id]).ok();
                }
                Some(_) => {
                    reject("board", &id, "not yours to change");
                    continue;
                }
            }
            touched.insert(id.clone());
            up_boards.push(id);
        }

        for (kind, table, items) in [("list", "lists", req.upserts.lists), ("card", "cards", req.upserts.cards)] {
            for v in items {
                let (Some(id), Some(board)) = (id_of(&v), board_of(&v)) else { continue };
                let old: Option<(String, String)> =
                    tx.query_row(&format!("SELECT board_id, data FROM {table} WHERE id = ?"), [&id], |r| Ok((r.get(0)?, r.get(1)?))).optional().ok().flatten();
                let mut v = v;
                let before: Option<Value> = old.as_ref().and_then(|(_, d)| serde_json::from_str(d).ok());
                let Some(a) = access::of(&tx, &board, &user.id) else {
                    reject(kind, &id, "you can only see this board");
                    continue;
                };
                // Moving between boards needs edit access to both.
                if let Some((from, _)) = old.as_ref().filter(|(b, _)| b != &board) {
                    if !a.edit || !can_edit(&tx, from) {
                        reject(kind, &id, "it's on a board you can't change");
                        continue;
                    }
                    touched.insert(from.clone());
                }
                if !a.edit {
                    // Card by card, only what their level or role allows.
                    let sees = |c: &str| access::sees_card(&tx, c, &user.id);
                    let kept = match (&before, kind) {
                        (Some(b), "card") => Some(access::merge_card(b, &v, &a, &user.display_name, &sees)),
                        (None, "card") => access::new_card(&v, &a, &user.display_name, &sees),
                        _ => None,
                    };
                    let Some(kept) = kept else {
                        reject(kind, &id, "you can only see this board");
                        continue;
                    };
                    if kept != v {
                        // Part of it isn't theirs to change: their app reloads to show what was kept.
                        reject(kind, &id, "only some of that change is yours to make");
                    }
                    if before.as_ref() == Some(&kept) {
                        continue;
                    }
                    v = kept;
                }
                if adds_foreign_file(&app, &tx, &user.id, before.as_ref().map(|b| b.to_string()).as_deref(), &v.to_string()) {
                    reject(kind, &id, "it has a file you can't open");
                    continue;
                }
                if kind == "card" {
                    // A card's bucket is on the card's own board. (Buckets come before cards in a change, so a
                    // new board's buckets are already here.) An app that sends something else gets what's kept.
                    let to = v["listId"].as_str().unwrap_or("").to_string();
                    let bucket_board: Option<String> = tx.query_row("SELECT board_id FROM lists WHERE id = ?", [&to], |r| r.get(0)).optional().ok().flatten();
                    if bucket_board.as_deref() != Some(board.as_str()) {
                        reject(kind, &id, "its bucket isn't on its board");
                        continue;
                    }
                    // A bucket can be kept for some people to move cards into (List.approvers).
                    let new_here = before.as_ref().is_none_or(|b| b["listId"] != v["listId"]);
                    if new_here && !a.owner && !approved(&tx, &to, &user.id) {
                        reject(kind, &id, "only some people can move cards there");
                        let Some(b) = before.as_ref().filter(|b| b["boardId"] == v["boardId"]) else { continue };
                        // Back as it was: the bucket's rules (done, labels…) came with the move.
                        let mut stay = b.clone();
                        stay["comments"] = v["comments"].clone();
                        v = stay;
                    }
                    social::sign_comments(&tx, before.as_ref(), &mut v, &user);
                    news.push((before, v.clone()));
                } else if !a.owner {
                    // Only the owner picks who may move cards into a bucket.
                    match before.as_ref().and_then(|b| b.get("approvers")) {
                        Some(x) => v["approvers"] = x.clone(),
                        None => {
                            v.as_object_mut().map(|o| o.remove("approvers"));
                        }
                    }
                }
                tx.execute(
                    &format!("INSERT INTO {table} (id, board_id, data, updated) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET board_id = ?2, data = ?3, updated = ?4"),
                    params![id, board, v.to_string(), t],
                )
                .ok();
                touched.insert(board);
                let out = if kind == "card" { &mut up_cards } else { &mut up_lists };
                out.push(v);
            }
        }

        for (kind, table, ids) in [("list", "lists", req.deletes.lists), ("card", "cards", req.deletes.cards)] {
            for id in ids {
                let Some((board, data)): Option<(String, String)> = tx.query_row(&format!("SELECT board_id, data FROM {table} WHERE id = ?"), [&id], |r| Ok((r.get(0)?, r.get(1)?))).optional().ok().flatten() else {
                    continue;
                };
                let list = serde_json::from_str::<Value>(&data).ok().and_then(|v| v["listId"].as_str().map(str::to_string));
                let ok = access::of(&tx, &board, &user.id).is_some_and(|a| a.edit || kind == "card" && access::may_delete(&a, list.as_deref()));
                if !ok {
                    reject(kind, &id, "not yours to remove");
                    continue;
                }
                tx.execute(&format!("DELETE FROM {table} WHERE id = ?"), [&id]).ok();
                touched.insert(board);
                out_del[table].as_array_mut().unwrap().push(json!(id));
            }
        }

        for id in req.deletes.boards {
            let Some(owner) = db::board_owner(&tx, &id).ok().flatten() else { continue };
            if owner != user.id && !user.is_admin {
                reject("board", &id, "only its owner can delete it (others can leave it)");
                continue;
            }
            audience_extra.extend(db::member_ids(&tx, &id).unwrap_or_default());
            tx.execute("DELETE FROM boards WHERE id = ?", [&id]).ok(); // buckets, cards, members, invites cascade
            touched.remove(&id);
            out_del["boards"].as_array_mut().unwrap().push(json!(id));
        }

        if let Some(doc) = &req.user {
            tx.execute(
                "INSERT INTO user_docs (user_id, data, updated) VALUES (?1, ?2, ?3) ON CONFLICT(user_id) DO UPDATE SET data = ?2, updated = ?3",
                params![user.id, doc.to_string(), t],
            )
            .ok();
        }

        let mut audience: BTreeSet<String> = audience_extra;
        for b in &touched {
            audience.extend(db::member_ids(&tx, b).unwrap_or_default());
        }
        tx.commit().map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;

        send_ops(&app, &db, &req.client, &up_boards, &up_lists, &up_cards, &out_del, &audience.into_iter().collect::<Vec<_>>());
        let mut followed = false;
        for (old, new) in &news {
            followed |= social::card_changed(&app, &db, old.as_ref(), new, &user);
        }
        // New cards they now follow: their app picks up its Follow buttons (once, however many cards).
        if followed {
            app.send(Event { users: vec![user.id.clone()], kind: "inbox", from: String::new(), json: "{}".into() });
        }
    }
    if let Some(doc) = req.user {
        app.send(Event { users: vec![user.id.clone()], kind: "user", from: req.client, json: doc.to_string() });
    }
    Ok(rejected)
}

#[derive(Deserialize)]
pub struct EventsQuery {
    #[serde(default)]
    client: String,
}

/// GET /api/events: live changes for this person (Server-Sent Events).
pub async fn events(State(app): State<App>, headers: HeaderMap, Query(q): Query<EventsQuery>) -> Response {
    let user = match auth::require(&app, &headers) {
        Ok(u) => u,
        Err(r) => return r.into_response(),
    };
    let rx = app.tx.subscribe();
    let hello = stream::once(async { Ok::<_, Infallible>(sse::Event::default().event("hello").data(json!({ "build": crate::files::web_build() }).to_string())) });
    let me = user.id.clone();
    // Which session this is, so signing out other devices leaves this one connected.
    let session = auth::session_hash(&headers).unwrap_or_default();
    let updates = stream::unfold((rx, me, q.client, session), |(mut rx, me, client, session)| async move {
        loop {
            match rx.recv().await {
                Ok(ev) if ev.users.iter().any(|u| u == &me) && (ev.from.is_empty() || ev.from != client) => {
                    if ev.kind == "signout" {
                        let keep = serde_json::from_str::<Value>(&ev.json).ok().and_then(|v| v["keep"].as_str().map(str::to_string));
                        if keep.as_deref() == Some(session.as_str()) {
                            continue;
                        }
                        return None;
                    }
                    return Some((Ok(sse::Event::default().event(ev.kind).data(ev.json)), (rx, me, client, session)));
                }
                Ok(_) => continue,
                // Too much happened at once to keep up: load everything again.
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                    return Some((Ok(sse::Event::default().event("reload").data("{}")), (rx, me, client, session)));
                }
                Err(_) => return None,
            }
        }
    });
    let s: std::pin::Pin<Box<dyn Stream<Item = Result<sse::Event, Infallible>> + Send>> =
        Box::pin(futures_util::StreamExt::chain(hello, updates));
    // A named "ping" (not a comment) so the app can tell a live stream from one a proxy is holding back,
    // and headers that ask proxies (Railway, nginx, Cloudflare) to pass events on at once.
    let keep = sse::KeepAlive::new().interval(std::time::Duration::from_secs(20)).event(sse::Event::default().event("ping").data("{}"));
    let mut res = sse::Sse::new(s).keep_alive(keep).into_response();
    let h = res.headers_mut();
    h.insert(axum::http::header::CACHE_CONTROL, axum::http::HeaderValue::from_static("no-cache, no-transform"));
    h.insert("x-accel-buffering", axum::http::HeaderValue::from_static("no"));
    res
}

/// GET /api/users: who's on this server (for inviting people and assigning tasks).
pub async fn directory(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let users: Vec<Value> = db::all_users(&db)
        .unwrap_or_default()
        .into_iter()
        .filter(|u| !u.disabled)
        .map(|u| {
            let mut v = db::profile(&db, &u.id);
            v["id"] = json!(u.id);
            v["username"] = json!(u.username);
            v["displayName"] = json!(u.display_name);
            v
        })
        .collect();
    Ok(Json(users).into_response())
}

/// A new display name: update the account and every card on your boards assigned to the old name.
pub fn rename_person(app: &App, user_id: &str, from: &str, to: &str) -> Result<(), ApiError> {
    let mut changed: Vec<(String, Value)> = vec![];
    let audience: BTreeSet<String>;
    {
        let db = app.db.lock().unwrap();
        db.execute("UPDATE users SET display_name = ? WHERE id = ?", params![to, user_id]).map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
        let boards = boards_of(&db, user_id);
        let mut aud = BTreeSet::new();
        for b in &boards {
            let mut st = db.prepare("SELECT id, data FROM cards WHERE board_id = ?").unwrap();
            let rows: Vec<(String, String)> = st.query_map([b], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().flatten().collect();
            for (id, data) in rows {
                let Ok(mut v) = serde_json::from_str::<Value>(&data) else { continue };
                let Some(arr) = v.get_mut("assignees").and_then(|a| a.as_array_mut()) else { continue };
                if !arr.iter().any(|x| x == from) {
                    continue;
                }
                for x in arr.iter_mut() {
                    if x == from {
                        *x = json!(to);
                    }
                }
                db.execute("UPDATE cards SET data = ?, updated = ? WHERE id = ?", params![v.to_string(), now(), id]).ok();
                changed.push((b.clone(), v));
            }
            aud.extend(db::member_ids(&db, b).unwrap_or_default());
        }
        audience = aud;
    }
    // Everyone sharing a board with you sees the new name (their people list comes from /api/data).
    app.send(Event { users: audience.into_iter().collect(), kind: "reload", from: String::new(), json: "{}".into() });
    let _ = changed;
    Ok(())
}
