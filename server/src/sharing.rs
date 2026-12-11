//! Sharing boards: the owner invites people by username, they accept (or decline) from their Home
//! page or inbox, members work on the board together, and anyone but the owner can leave. Each member can
//! change anything ("member"), check off ("check": comments, plus status and checklist ticks on
//! their own cards) or only see the board ("view"); the owner picks, and can change it later.
//! A board can also be shared with a team (teams.rs), or opened to everyone on the server.

use crate::{access, auth, db, err, now, random_hex, social, teams, App, ApiResult, Event};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

pub fn board_title(db: &rusqlite::Connection, board: &str) -> String {
    db.query_row("SELECT data FROM boards WHERE id = ?", [board], |r| r.get::<_, String>(0))
        .ok()
        .and_then(|d| serde_json::from_str::<Value>(&d).ok())
        .and_then(|v| v.get("title").and_then(|t| t.as_str()).map(str::to_string))
        .unwrap_or_else(|| "a board".into())
}

/// Tell everyone on a board (and anyone else listed) to reload, after membership changes.
fn reload(app: &App, board: &str, also: &[&str]) {
    let mut users = db::member_ids(&app.db.lock().unwrap(), board).unwrap_or_default();
    users.extend(also.iter().map(|s| s.to_string()));
    app.send(Event { users, kind: "reload", from: String::new(), json: "{}".into() });
}

/// May `user` invite, remove or re-role someone who has (or gets) `role`? The owner and admins: always.
/// A role that may invite: only for roles below it in the list, so nobody can hand out more than they have.
pub fn may_manage(db: &rusqlite::Connection, board: &str, user: &db::User, role: &str) -> bool {
    if user.is_admin || db::board_owner(db, board).ok().flatten().as_deref() == Some(user.id.as_str()) {
        return true;
    }
    let Some(a) = access::of(db, board, &user.id).filter(|a| a.invite) else { return false };
    role == "view" || role.starts_with("r:") && access::of_role(&access::roles(db, board), role).rank > a.rank
}

/// GET /api/boards/{id}/sharing: members and pending invitations.
pub async fn sharing(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    if !db::is_member(&db, &board, &user.id).unwrap_or(false) && !user.is_admin {
        return Err(err(StatusCode::FORBIDDEN, "That board isn't shared with you."));
    }
    let mut st = db
        .prepare("SELECT i.id, u.id, u.display_name, u.username, i.created, i.role FROM invites i JOIN users u ON u.id = i.to_user WHERE i.board_id = ?")
        .unwrap();
    let pending: Vec<Value> = st
        .query_map([&board], |r| {
            Ok(json!({ "id": r.get::<_, String>(0)?, "userId": r.get::<_, String>(1)?, "displayName": r.get::<_, String>(2)?, "username": r.get::<_, String>(3)?, "created": r.get::<_, i64>(4)?, "role": r.get::<_, String>(5)? }))
        })
        .unwrap()
        .flatten()
        .collect();
    Ok(Json(json!({
        "ownerId": db::board_owner(&db, &board).ok().flatten(),
        "members": db::members(&db, &board).unwrap_or_default(),
        "pending": pending,
        "teams": teams::board_teams(&db, &board),
        "open": open_role(&db, &board),
        "public": public_token(&db, &board),
    }))
    .into_response())
}

#[derive(Deserialize)]
pub struct InviteReq {
    username: String,
    /// "member" (the default), "check" or "view".
    #[serde(default)]
    role: Option<String>,
}

/// POST /api/boards/{id}/invite: the owner invites someone by username.
pub async fn invite(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>, Json(req): Json<InviteReq>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let role = req.role.unwrap_or_else(|| "member".into());
    let to = {
        let db = app.db.lock().unwrap();
        db::board_owner(&db, &board).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "No such board"))?;
        if !db::valid_role(&db, &board, &role) {
            return Err(err(StatusCode::BAD_REQUEST, "Pick what they can do."));
        }
        if !may_manage(&db, &board, &user, &role) {
            return Err(err(StatusCode::FORBIDDEN, "You can't invite people with that role."));
        }
        let (to, _) = db::user_by_name(&db, req.username.trim()).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "There's no one with that username."))?;
        if to.disabled {
            return Err(err(StatusCode::BAD_REQUEST, "That account is turned off."));
        }
        if db::is_member(&db, &board, &to.id).unwrap_or(false) {
            return Err(err(StatusCode::CONFLICT, &format!("{} is already on this board.", to.display_name)));
        }
        // Someone who blocked you can't get invitations from you.
        if social::is_blocked(&db, &to.id, &user.id) {
            return Err(err(StatusCode::FORBIDDEN, &format!("You can't invite {}.", to.display_name)));
        }
        let n = db
            .execute(
                "INSERT OR IGNORE INTO invites (id, board_id, from_user, to_user, created, role) VALUES (?, ?, ?, ?, ?, ?)",
                params![random_hex(10), board, user.id, to.id, now(), role],
            )
            .unwrap_or(0);
        // It's in their inbox too, with Accept and Decline (until they answer, or it's cancelled).
        if n > 0 {
            social::notify(&app, &db, &to.id, "invite", &board, None, &user, &board_title(&db, &board));
        }
        to
    };
    app.send(Event { users: vec![to.id.clone()], kind: "invites", from: String::new(), json: "{}".into() });
    Ok(Json(json!({ "ok": true, "displayName": to.display_name })).into_response())
}

/// GET /api/invites: invitations waiting for you.
pub async fn my_invites(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let mut st = db
        .prepare("SELECT i.id, i.board_id, u.display_name, i.created FROM invites i JOIN users u ON u.id = i.from_user WHERE i.to_user = ? ORDER BY i.created DESC")
        .unwrap();
    let rows: Vec<(String, String, String, i64)> = st.query_map([&user.id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).unwrap().flatten().collect();
    let out: Vec<Value> = rows
        .into_iter()
        .map(|(id, board, from, created)| json!({ "id": id, "boardId": board, "boardTitle": board_title(&db, &board), "from": from, "created": created }))
        .collect();
    Ok(Json(out).into_response())
}

/// POST /api/invites/{id}/accept or /decline.
pub async fn answer_invite(State(app): State<App>, headers: HeaderMap, Path((id, answer)): Path<(String, String)>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let board = {
        let db = app.db.lock().unwrap();
        let (board, to, role): (String, String, String) = db
            .query_row("SELECT board_id, to_user, role FROM invites WHERE id = ?", [&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()
            .ok()
            .flatten()
            .ok_or_else(|| err(StatusCode::NOT_FOUND, "That invitation is gone (it may have been cancelled)."))?;
        if to != user.id {
            return Err(err(StatusCode::FORBIDDEN, "That invitation isn't yours."));
        }
        db.execute("DELETE FROM invites WHERE id = ?", [&id]).ok();
        forget_invite(&db, &board, &user.id);
        if answer == "accept" {
            let role = if db::valid_role(&db, &board, &role) { role } else { "view".into() };
            // On it through a team already: now in their own right, with the role they were invited with.
            db.execute(
                "INSERT INTO members (board_id, user_id, role, added) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(board_id, user_id) DO UPDATE SET role = ?3, via = NULL WHERE via IS NOT NULL",
                params![board, user.id, role, now()],
            )
            .ok();
        }
        board
    };
    if answer == "accept" {
        reload(&app, &board, &[]);
    }
    app.send(Event { users: vec![user.id.clone()], kind: "inbox", from: String::new(), json: "{}".into() });
    Ok("ok".into_response())
}

/// DELETE /api/invites/{id}: the owner cancels a pending invitation.
pub async fn cancel_invite(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let (board, to, role): (String, String, String) = db
        .query_row("SELECT board_id, to_user, role FROM invites WHERE id = ?", [&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()
        .ok()
        .flatten()
        .ok_or_else(|| err(StatusCode::NOT_FOUND, "That invitation is gone."))?;
    if !may_manage(&db, &board, &user, &role) {
        return Err(err(StatusCode::FORBIDDEN, "You can't cancel that invitation."));
    }
    db.execute("DELETE FROM invites WHERE id = ?", [&id]).ok();
    forget_invite(&db, &board, &to);
    drop(db);
    app.send(Event { users: vec![to.clone()], kind: "invites", from: String::new(), json: "{}".into() });
    app.send(Event { users: vec![to], kind: "inbox", from: String::new(), json: "{}".into() });
    Ok("ok".into_response())
}

/// DELETE /api/boards/{id}/members/{user}: the owner (or an admin) removes someone.
pub async fn remove_member(State(app): State<App>, headers: HeaderMap, Path((board, member)): Path<(String, String)>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    {
        let db = app.db.lock().unwrap();
        let owner = db::board_owner(&db, &board).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "No such board"))?;
        if !may_manage(&db, &board, &user, &db::role_of(&db, &board, &member).unwrap_or_default()) {
            return Err(err(StatusCode::FORBIDDEN, "You can't remove them from this board."));
        }
        if member == owner {
            return Err(err(StatusCode::BAD_REQUEST, "The owner can't be removed. Give the board to someone else first."));
        }
        if let Some(team) = db::via_team(&db, &board, &member) {
            let name = team_name(&db, &team);
            return Err(err(StatusCode::CONFLICT, &format!("They're on this board through the team \u{201c}{name}\u{201d}. Take them off the team, or take the team off this board.")));
        }
        db.execute("DELETE FROM members WHERE board_id = ? AND user_id = ?", params![board, member]).ok();
        // In a team the board is shared with: they keep that team's access.
        teams::sync_board(&db, &board);
    }
    reload(&app, &board, &[&member]);
    Ok("ok".into_response())
}

#[derive(Deserialize)]
pub struct RoleReq {
    role: String,
}

/// POST /api/boards/{id}/members/{user}: the owner (or an admin) changes what someone may do.
pub async fn set_role(State(app): State<App>, headers: HeaderMap, Path((board, member)): Path<(String, String)>, Json(req): Json<RoleReq>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    {
        let db = app.db.lock().unwrap();
        let owner = db::board_owner(&db, &board).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "No such board"))?;
        if !db::valid_role(&db, &board, &req.role) {
            return Err(err(StatusCode::BAD_REQUEST, "Pick what they can do."));
        }
        let now_role = db::role_of(&db, &board, &member).unwrap_or_default();
        if !may_manage(&db, &board, &user, &req.role) || !may_manage(&db, &board, &user, &now_role) {
            return Err(err(StatusCode::FORBIDDEN, "You can't change what they can do."));
        }
        if member == owner {
            return Err(err(StatusCode::BAD_REQUEST, "The owner can always change everything."));
        }
        // Someone on the board through a team gets this role in their own right.
        let n = db.execute("UPDATE members SET role = ?, via = NULL WHERE board_id = ? AND user_id = ?", params![req.role, board, member]).unwrap_or(0);
        if n == 0 {
            return Err(err(StatusCode::NOT_FOUND, "They aren't on this board."));
        }
    }
    reload(&app, &board, &[]);
    Ok("ok".into_response())
}

/// POST /api/boards/{id}/leave: stop being a member of someone else's board.
pub async fn leave(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    {
        let db = app.db.lock().unwrap();
        if db::board_owner(&db, &board).ok().flatten().as_deref() == Some(user.id.as_str()) {
            return Err(err(StatusCode::BAD_REQUEST, "You own this board. Give it to someone else first, or delete it."));
        }
        let team: Option<String> = db
            .query_row(
                "SELECT t.name FROM board_teams bt JOIN team_members tm ON tm.team_id = bt.team_id JOIN teams t ON t.id = bt.team_id WHERE bt.board_id = ? AND tm.user_id = ? LIMIT 1",
                params![board, user.id],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten();
        if let Some(name) = team {
            return Err(err(StatusCode::CONFLICT, &format!("You're on this board through the team \u{201c}{name}\u{201d}. Leave the team to leave the board.")));
        }
        db.execute("DELETE FROM members WHERE board_id = ? AND user_id = ?", params![board, user.id]).ok();
    }
    reload(&app, &board, &[&user.id]);
    Ok("ok".into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferReq {
    user_id: String,
}

/// POST /api/boards/{id}/transfer: the owner (or an admin) gives the board to another member.
pub async fn transfer(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>, Json(req): Json<TransferReq>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    set_owner(&app, &board, &req.user_id, Some(&user))?;
    Ok("ok".into_response())
}

/// Make someone the owner (adding them as a member if needed). `by` = None for admin tools.
pub fn set_owner(app: &App, board: &str, new_owner: &str, by: Option<&db::User>) -> Result<(), crate::ApiError> {
    {
        let db = app.db.lock().unwrap();
        let owner = db::board_owner(&db, board).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "No such board"))?;
        if let Some(u) = by {
            if owner != u.id && !u.is_admin {
                return Err(err(StatusCode::FORBIDDEN, "Only the board's owner can give it away."));
            }
            // An owner gives the board to someone already on it (an admin may give it to anyone).
            if !u.is_admin && !db::is_member(&db, board, new_owner).unwrap_or(false) {
                return Err(err(StatusCode::BAD_REQUEST, "You can give the board to someone on it. Invite them first."));
            }
        }
        if db::user_by_id(&db, new_owner).ok().flatten().is_none() {
            return Err(err(StatusCode::NOT_FOUND, "No such user"));
        }
        db.execute("UPDATE boards SET owner_id = ? WHERE id = ?", params![new_owner, board]).ok();
        db.execute("UPDATE members SET role = 'member' WHERE board_id = ? AND user_id = ?", params![board, owner]).ok();
        db.execute(
            "INSERT INTO members (board_id, user_id, role, added) VALUES (?1, ?2, 'owner', ?3) ON CONFLICT(board_id, user_id) DO UPDATE SET role = 'owner', via = NULL",
            params![board, new_owner, now()],
        )
        .ok();
    }
    reload(app, board, &[]);
    Ok(())
}

fn team_name(db: &rusqlite::Connection, team: &str) -> String {
    db.query_row("SELECT name FROM teams WHERE id = ?", [team], |r| r.get(0)).unwrap_or_default()
}

/// An invitation was answered or cancelled: it leaves the person's inbox.
fn forget_invite(db: &rusqlite::Connection, board: &str, user: &str) {
    db.execute("DELETE FROM inbox WHERE user_id = ? AND kind = 'invite' AND board_id = ?", params![user, board]).ok();
}

// ---- Boards open to everyone on the server ----

/// The role anyone on the server gets by joining, if the board is open.
pub fn open_role(db: &rusqlite::Connection, board: &str) -> Option<String> {
    db.query_row("SELECT open FROM board_opts WHERE board_id = ?", [board], |r| r.get::<_, Option<String>>(0)).optional().ok().flatten().flatten()
}

#[derive(Deserialize)]
pub struct OpenReq {
    /// The role people get when they join. None: the board isn't open any more (people already on it stay).
    role: Option<String>,
}

/// POST /api/boards/{id}/open: the owner (or an admin) opens the board to everyone on the server, or stops.
pub async fn set_open(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>, Json(req): Json<OpenReq>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let owner = db::board_owner(&db, &board).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "No such board"))?;
    if owner != user.id && !user.is_admin {
        return Err(err(StatusCode::FORBIDDEN, "Only the board's owner can open it to everyone."));
    }
    if let Some(role) = &req.role {
        if !db::valid_role(&db, &board, role) {
            return Err(err(StatusCode::BAD_REQUEST, "Pick what they can do."));
        }
    }
    db.execute("INSERT OR IGNORE INTO board_opts (board_id) VALUES (?)", [&board]).ok();
    db.execute("UPDATE board_opts SET open = ? WHERE board_id = ?", params![req.role, board]).ok();
    // Everyone's list of open boards changes.
    let everyone: Vec<String> = db.prepare("SELECT id FROM users WHERE disabled = 0").and_then(|mut st| st.query_map([], |r| r.get(0))?.collect()).unwrap_or_default();
    app.send(Event { users: everyone, kind: "openBoards", from: String::new(), json: "{}".into() });
    Ok(Json(json!({ "open": req.role })).into_response())
}

/// GET /api/open-boards: boards anyone on this server can join (leaving out those whose owner blocked you).
pub async fn open_boards(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let rows: Vec<(String, String, String, String)> = db
        .prepare(
            "SELECT b.id, b.data, o.open, u.display_name FROM board_opts o JOIN boards b ON b.id = o.board_id JOIN users u ON u.id = b.owner_id
             WHERE o.open IS NOT NULL AND b.owner_id NOT IN (SELECT user_id FROM blocks WHERE blocked_id = ?)",
        )
        .and_then(|mut st| st.query_map([&user.id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect())
        .unwrap_or_default();
    let mut out: Vec<Value> = rows
        .into_iter()
        .filter_map(|(id, data, role, owner)| {
            let b: Value = serde_json::from_str(&data).ok()?;
            (b["archived"] != true).then(|| {
                let people: i64 = db.query_row("SELECT COUNT(*) FROM members WHERE board_id = ?", [&id], |r| r.get(0)).unwrap_or(0);
                // A role of the board's own: its name (the app names the simple levels itself).
                let role_name = role.strip_prefix("r:").and_then(|r| access::roles(&db, &id).into_iter().find(|x| x["id"] == r)).and_then(|r| r["name"].as_str().map(str::to_string));
                json!({
                    "id": id, "title": b["title"], "color": b["color"], "icon": b["icon"], "description": b["description"].as_str().unwrap_or("").chars().take(200).collect::<String>(),
                    "owner": owner, "people": people, "role": role, "roleName": role_name, "joined": db::is_member(&db, &id, &user.id).unwrap_or(false),
                })
            })
        })
        .collect();
    out.sort_by_key(|b| b["title"].as_str().unwrap_or("").to_lowercase());
    Ok(Json(out).into_response())
}

/// POST /api/boards/{id}/join: join an open board, with the role its owner picked.
pub async fn join(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    {
        let db = app.db.lock().unwrap();
        let owner = db::board_owner(&db, &board).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "No such board"))?;
        let role = open_role(&db, &board).filter(|r| db::valid_role(&db, &board, r)).ok_or_else(|| err(StatusCode::FORBIDDEN, "That board isn't open to everyone any more."))?;
        if social::is_blocked(&db, &owner, &user.id) {
            return Err(err(StatusCode::FORBIDDEN, "You can't join that board."));
        }
        if db::is_member(&db, &board, &user.id).unwrap_or(false) {
            return Ok("ok".into_response());
        }
        db.execute("INSERT INTO members (board_id, user_id, role, added) VALUES (?, ?, ?, ?)", params![board, user.id, role, now()]).ok();
        forget_invite(&db, &board, &user.id);
        db.execute("DELETE FROM invites WHERE board_id = ? AND to_user = ?", params![board, user.id]).ok();
    }
    reload(&app, &board, &[]);
    Ok("ok".into_response())
}

// ---- A read-only link for anyone ----

/// The board's public link token, if it has one.
pub fn public_token(db: &rusqlite::Connection, board: &str) -> Option<String> {
    db.query_row("SELECT public FROM board_opts WHERE board_id = ?", [board], |r| r.get::<_, Option<String>>(0)).optional().ok().flatten().flatten()
}

#[derive(Deserialize)]
pub struct PublicReq {
    on: bool,
}

/// POST /api/boards/{id}/public: the owner (or an admin) makes a read-only link anyone can open, or turns it
/// off. Turning it on again makes a new link, so an old one that went too far stops working.
pub async fn set_public(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>, Json(req): Json<PublicReq>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let owner = db::board_owner(&db, &board).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "No such board"))?;
    if owner != user.id && !user.is_admin {
        return Err(err(StatusCode::FORBIDDEN, "Only the board's owner can make a public link."));
    }
    let token = req.on.then(|| public_token(&db, &board).unwrap_or_else(|| random_hex(16)));
    db.execute("INSERT OR IGNORE INTO board_opts (board_id) VALUES (?)", [&board]).ok();
    db.execute("UPDATE board_opts SET public = ? WHERE board_id = ?", params![token, board]).ok();
    Ok(Json(json!({ "public": token })).into_response())
}

/// What a public link shows: the board's name, look, buckets and open cards, with their labels, dates, status
/// and checklists. Never people, comments, files, history or archived things.
fn public_view(db: &rusqlite::Connection, token: &str) -> Option<Value> {
    let board: String = db.query_row("SELECT board_id FROM board_opts WHERE public = ?", [token], |r| r.get(0)).ok()?;
    let rows = |sql: &str| -> Vec<Value> {
        db.prepare(sql)
            .and_then(|mut st| st.query_map([&board], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>())
            .unwrap_or_default()
            .iter()
            .filter_map(|d| serde_json::from_str::<Value>(d).ok())
            .filter(|v| v["archived"] != true)
            .collect()
    };
    let b: Value = db.query_row("SELECT data FROM boards WHERE id = ?", [&board], |r| r.get::<_, String>(0)).ok().and_then(|d| serde_json::from_str(&d).ok())?;
    let pick = |v: &Value, keys: &[&str]| -> Value {
        Value::Object(keys.iter().filter_map(|k| v.get(*k).map(|x| (k.to_string(), x.clone()))).collect())
    };
    let mut board_out = pick(&b, &["title", "description", "color", "icon", "labels", "priorities"]);
    // A picture background is a file only members may fetch; colors travel.
    if matches!(b["background"]["type"].as_str(), Some("color" | "gradient")) {
        board_out["background"] = b["background"].clone();
    }
    let lists: Vec<Value> = rows("SELECT data FROM lists WHERE board_id = ?").iter().map(|l| pick(l, &["id", "title", "order", "color"])).collect();
    let cards: Vec<Value> = rows("SELECT data FROM cards WHERE board_id = ?")
        .iter()
        .filter(|c| lists.iter().any(|l| l["id"] == c["listId"]))
        .map(|c| {
            let mut out = pick(c, &["id", "listId", "title", "description", "labelIds", "priority", "progress", "startDate", "dueDate", "order"]);
            out["checklist"] = Value::Array(c["checklist"].as_array().into_iter().flatten().map(|i| pick(i, &["text", "done"])).collect());
            out
        })
        .collect();
    Some(json!({ "board": board_out, "lists": lists, "cards": cards }))
}

/// GET /api/public/{token}: a board's public link, for anyone (no account).
pub async fn public(State(app): State<App>, Path(token): Path<String>) -> axum::response::Response {
    let view = {
        let db = app.db.lock().unwrap();
        (token.len() == 32 && token.chars().all(|c| c.is_ascii_hexdigit())).then(|| public_view(&db, &token)).flatten()
    };
    match view {
        Some(v) => ([(axum::http::header::CACHE_CONTROL, "no-store"), (axum::http::HeaderName::from_static("x-robots-tag"), "noindex")], Json(v)).into_response(),
        None => err(StatusCode::NOT_FOUND, "This link doesn't work any more. Ask whoever shared it for a new one.").into_response(),
    }
}
