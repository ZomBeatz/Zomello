//! The admin menu: create and manage accounts, see and manage every board (owner, members, delete),
//! server info, and backups.

use crate::{auth, db, err, now, random_hex, sharing, App, ApiResult, Event};
use axum::{
    body::Body,
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

/// GET /api/admin/users
pub async fn users(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let out: Vec<Value> = db::all_users(&db)
        .unwrap_or_default()
        .into_iter()
        .map(|u| {
            let boards: i64 = db.query_row("SELECT COUNT(*) FROM members WHERE user_id = ?", [&u.id], |r| r.get(0)).unwrap_or(0);
            let owned: i64 = db.query_row("SELECT COUNT(*) FROM boards WHERE owner_id = ?", [&u.id], |r| r.get(0)).unwrap_or(0);
            let no_password: bool = db.query_row("SELECT pass_hash = '' FROM users WHERE id = ?", [&u.id], |r| r.get(0)).unwrap_or(false);
            let mut v = serde_json::to_value(&u).unwrap();
            // Added with a sign-in link they haven't used yet.
            v["needsPassword"] = json!(no_password);
            v["twoStep"] = json!(crate::totp::needed(&db, &u.id));
            v["boards"] = json!(boards);
            v["ownedBoards"] = json!(owned);
            v
        })
        .collect();
    Ok(Json(out).into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewUser {
    username: String,
    display_name: String,
    /// Empty: they get a sign-in link and pick their own.
    #[serde(default)]
    password: String,
    #[serde(default)]
    is_admin: bool,
}

/// POST /api/admin/users: create an account. Without a password, the answer has a sign-in link to send
/// them (they pick their own password); with one, share the username and password.
pub async fn create_user(State(app): State<App>, headers: HeaderMap, Json(req): Json<NewUser>) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let username = auth::check_username(&req.username)?;
    let hash = if req.password.is_empty() {
        String::new()
    } else {
        auth::check_password_rules(&req.password)?;
        auth::hash_async(&req.password).await
    };
    let db = app.db.lock().unwrap();
    auth::username_free(&db, &username)?;
    let name = auth::check_display_name(&db, &req.display_name, &username, None)?;
    let id = random_hex(12);
    db.execute(
        "INSERT INTO users (id, username, display_name, pass_hash, is_admin, created) VALUES (?, ?, ?, ?, ?, ?)",
        params![id, username, name, hash, req.is_admin as i64, now()],
    )
    .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
    let link = hash.is_empty().then(|| auth::make_account_link(&db, &id));
    drop(db);
    auth::people_changed(&app);
    Ok(Json(json!({ "id": id, "link": link })).into_response())
}

/// POST /api/admin/users/{id}/link: a sign-in link for them (to set up their account, or pick a new
/// password when they've forgotten it). Their password keeps working until they use it.
pub async fn sign_in_link(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let user = db::user_by_id(&db, &id).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "No such user"))?;
    if user.disabled {
        return Err(err(StatusCode::BAD_REQUEST, "That account is turned off. Turn it back on first."));
    }
    Ok(Json(auth::make_account_link(&db, &id)).into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserPatch {
    display_name: Option<String>,
    is_admin: Option<bool>,
    disabled: Option<bool>,
    password: Option<String>,
    /// false: turn off their two-step sign-in (they lost their phone and their backup codes).
    two_step: Option<bool>,
}

/// PATCH /api/admin/users/{id}: rename, make/unmake admin, turn off/on, set a new password.
pub async fn update_user(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>, Json(req): Json<UserPatch>) -> ApiResult {
    let me = auth::require_admin(&app, &headers)?;
    let target = db::user_by_id(&app.db.lock().unwrap(), &id).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "No such user"))?;
    if id == me.id && (req.is_admin == Some(false) || req.disabled == Some(true)) {
        return Err(err(StatusCode::BAD_REQUEST, "You can't remove your own admin rights or turn off your own account."));
    }
    if let Some(pw) = &req.password {
        auth::check_password_rules(pw)?;
    }
    if let Some(name) = req.display_name.as_deref().map(str::trim).filter(|n| !n.is_empty() && *n != target.display_name) {
        let name = auth::check_display_name(&app.db.lock().unwrap(), name, "", Some(&id))?;
        crate::sync::rename_person(&app, &id, &target.display_name, &name)?;
    }
    let new_hash = match &req.password {
        Some(pw) => Some(auth::hash_async(pw).await),
        None => None,
    };
    let mut signout = false;
    {
        let db = app.db.lock().unwrap();
        if let Some(a) = req.is_admin {
            db.execute("UPDATE users SET is_admin = ? WHERE id = ?", params![a as i64, id]).ok();
        }
        if let Some(d) = req.disabled {
            db.execute("UPDATE users SET disabled = ? WHERE id = ?", params![d as i64, id]).ok();
            if d {
                db.execute("DELETE FROM sessions WHERE user_id = ?", [&id]).ok();
                signout = true;
            }
        }
        if req.two_step == Some(false) {
            crate::totp::turn_off(&db, &id);
        }
        if let Some(hash) = &new_hash {
            db.execute("UPDATE users SET pass_hash = ? WHERE id = ?", params![hash, id]).ok();
            db.execute("DELETE FROM sessions WHERE user_id = ?", [&id]).ok();
            db.execute("DELETE FROM account_links WHERE user_id = ?", [&id]).ok();
            signout = true;
        }
    }
    if signout {
        app.send(Event { users: vec![id], kind: "signout", from: String::new(), json: "{}".into() });
    }
    auth::people_changed(&app);
    Ok("ok".into_response())
}

/// DELETE /api/admin/users/{id}: remove an account. Boards they own go to you (the admin), so
/// nobody else loses access to shared work.
pub async fn delete_user(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>) -> ApiResult {
    let me = auth::require_admin(&app, &headers)?;
    if id == me.id {
        return Err(err(StatusCode::BAD_REQUEST, "You can't delete your own account."));
    }
    let owned: Vec<String> = {
        let db = app.db.lock().unwrap();
        let mut st = db.prepare("SELECT id FROM boards WHERE owner_id = ?").unwrap();
        let ids = st.query_map([&id], |r| r.get(0)).unwrap().flatten().collect();
        ids
    };
    for b in &owned {
        sharing::set_owner(&app, b, &me.id, None)?;
    }
    let avatar = {
        let db = app.db.lock().unwrap();
        let avatar: Option<String> = db.query_row("SELECT avatar FROM users WHERE id = ?", [&id], |r| r.get(0)).ok().flatten();
        db.execute("DELETE FROM users WHERE id = ?", [&id]).map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
        avatar
    };
    // Their picture goes with them.
    if let Some(a) = avatar {
        crate::files::remove_upload(&app, &a).await;
    }
    app.send(Event { users: vec![id], kind: "signout", from: String::new(), json: "{}".into() });
    auth::people_changed(&app);
    Ok(Json(json!({ "boardsMovedToYou": owned.len() })).into_response())
}

/// GET /api/admin/boards: every board, with owner, members and counts.
pub async fn boards(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let mut st = db.prepare("SELECT id, owner_id, data, updated FROM boards").unwrap();
    let rows: Vec<(String, String, String, i64)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).unwrap().flatten().collect();
    let mut out: Vec<Value> = rows
        .into_iter()
        .map(|(id, owner, data, updated)| {
            let v: Value = serde_json::from_str(&data).unwrap_or(json!({}));
            let cards: i64 = db.query_row("SELECT COUNT(*) FROM cards WHERE board_id = ?", [&id], |r| r.get(0)).unwrap_or(0);
            json!({
                "id": id,
                "title": v.get("title").cloned().unwrap_or(json!("(untitled)")),
                "color": v.get("color").cloned().unwrap_or(json!("#888")),
                "archived": v.get("archived").cloned().unwrap_or(json!(false)),
                "ownerId": owner,
                "members": db::members(&db, &id).unwrap_or_default(),
                "cards": cards,
                "updated": updated,
            })
        })
        .collect();
    out.sort_by(|a, b| a["title"].as_str().unwrap_or("").to_lowercase().cmp(&b["title"].as_str().unwrap_or("").to_lowercase()));
    Ok(Json(out).into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardOwner {
    owner_id: String,
}

/// PATCH /api/admin/boards/{id}: give a board to someone.
pub async fn set_board_owner(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>, Json(req): Json<BoardOwner>) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    sharing::set_owner(&app, &id, &req.owner_id, None)?;
    Ok("ok".into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddMember {
    user_id: String,
}

/// POST /api/admin/boards/{id}/members: add someone to a board directly (no invitation).
pub async fn add_member(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>, Json(req): Json<AddMember>) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let users = {
        let db = app.db.lock().unwrap();
        if db::board_owner(&db, &id).ok().flatten().is_none() {
            return Err(err(StatusCode::NOT_FOUND, "No such board"));
        }
        db.execute("INSERT INTO members (board_id, user_id, role, added) VALUES (?1, ?2, 'member', ?3) ON CONFLICT(board_id, user_id) DO UPDATE SET via = NULL", params![id, req.user_id, now()])
            .map_err(|e| err(StatusCode::BAD_REQUEST, &e.to_string()))?;
        db.execute("DELETE FROM invites WHERE board_id = ? AND to_user = ?", params![id, req.user_id]).ok();
        db::member_ids(&db, &id).unwrap_or_default()
    };
    app.send(Event { users, kind: "reload", from: String::new(), json: "{}".into() });
    Ok("ok".into_response())
}

/// DELETE /api/admin/boards/{id}: delete a board for everyone.
pub async fn delete_board(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let users = {
        let db = app.db.lock().unwrap();
        let users = db::member_ids(&db, &id).unwrap_or_default();
        db.execute("DELETE FROM boards WHERE id = ?", [&id]).ok();
        users
    };
    app.send(Event { users, kind: "reload", from: String::new(), json: "{}".into() });
    Ok("ok".into_response())
}

/// GET /api/admin/info: version, counts, where the data lives and how big it is.
pub async fn info(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let count = |sql: &str| db.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap_or(0);
    let size = |p: &std::path::Path| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
    let attach_bytes: u64 = crate::storage::bytes_once(&app.config.data_dir.join("attachments"));
    let backups = list_backups(&app);
    Ok(Json(json!({
        "version": env!("CARGO_PKG_VERSION"),
        "users": count("SELECT COUNT(*) FROM users"),
        "boards": count("SELECT COUNT(*) FROM boards"),
        "cards": count("SELECT COUNT(*) FROM cards"),
        "sessions": count("SELECT COUNT(*) FROM sessions"),
        "dataDir": app.config.data_dir.to_string_lossy(),
        "dbBytes": size(&app.config.data_dir.join("zomello.db")),
        "attachmentBytes": attach_bytes,
        "backups": backups,
        "publicUrl": app.config.public_url,
        "selfCert": app.config.self_cert,
    }))
    .into_response())
}

/// The backups in a backups folder, by name.
pub fn backup_names(dir: &std::path::Path) -> Vec<String> {
    std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| n.ends_with(".db") || n.ends_with(".db.gz")).collect()
}

pub fn list_backups(app: &App) -> Vec<Value> {
    let mut v: Vec<Value> = std::fs::read_dir(app.config.data_dir.join("backups"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            // Older daily ones are packed (.db.gz): see storage::pack_backups.
            (name.ends_with(".db") || name.ends_with(".db.gz")).then(|| json!({ "name": name, "bytes": e.metadata().map(|m| m.len()).unwrap_or(0) }))
        })
        .collect();
    v.sort_by(|a, b| b["name"].as_str().cmp(&a["name"].as_str()));
    v
}

/// A consistent copy of the database (taken while running), into the backups folder.
pub fn snapshot(app: &App, name: &str) -> Result<std::path::PathBuf, String> {
    let dir = app.config.data_dir.join("backups");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(name);
    let _ = std::fs::remove_file(&path);
    if let Err(e) = app.db.lock().unwrap().execute("VACUUM INTO ?", [path.to_string_lossy().to_string()]) {
        // A half-made copy isn't a backup (and would stop today's from being tried again).
        let _ = std::fs::remove_file(&path);
        return Err(e.to_string());
    }
    Ok(path)
}

/// GET /api/admin/backup: download a fresh copy of the database (attachments live in the data folder).
pub async fn backup(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let name = format!("zomello-manual-{}.db", crate::stamp());
    let path = snapshot(&app, &name).map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e))?;
    let bytes = tokio::fs::read(&path).await;
    // A download isn't kept on the server (only the daily ones are, and they're cleaned up).
    let _ = tokio::fs::remove_file(&path).await;
    let bytes = bytes.map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
    Ok((
        [(header::CONTENT_TYPE, "application/vnd.sqlite3".to_string()), (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{name}\""))],
        Body::from(bytes),
    )
        .into_response())
}

/// Sessions for a user (admin view): when and from what.
pub async fn sessions(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let mut st = db.prepare("SELECT created, last_seen, agent FROM sessions WHERE user_id = ? ORDER BY last_seen DESC").unwrap();
    let out: Vec<Value> = st
        .query_map([&id], |r| Ok(json!({ "created": r.get::<_, i64>(0)?, "lastSeen": r.get::<_, i64>(1)?, "agent": r.get::<_, Option<String>>(2)? })))
        .unwrap()
        .flatten()
        .collect();
    let _ = db.query_row("SELECT 1", [], |_| Ok(())).optional();
    Ok(Json(out).into_response())
}
