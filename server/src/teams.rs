//! Teams: groups of people on a server. Share a board with a whole team and everyone in it is on the board;
//! joining a team gives you its boards, leaving takes them away. Anyone can make a team. Its managers (and
//! the server's admins) add and remove people.
//!
//! Team access is kept in `members` like any other (`via` = "team:<id>"), so everything that checks access
//! works unchanged. Someone added to a board in their own right keeps that role; someone in two teams that
//! share a board gets the better of the two roles.

use crate::{access, auth, db, err, now, random_hex, sharing, social, App, ApiResult, Event};
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

/// How much a role may do, to pick the better of two: lower is more.
fn weight(roles: &[Value], role: &str) -> i64 {
    match role {
        "owner" => 0,
        "member" => 1,
        "check" => 10_000,
        "view" => 10_001,
        r => r.strip_prefix("r:").and_then(|id| roles.iter().position(|x| x["id"] == id)).map_or(10_002, |i| 2 + i as i64),
    }
}

fn strings(db: &Connection, sql: &str, p: impl rusqlite::Params) -> Vec<String> {
    db.prepare(sql).and_then(|mut st| st.query_map(p, |r| r.get(0))?.collect()).unwrap_or_default()
}

/// Bring a board's team access up to date. Returns everyone whose access changed.
pub fn sync_board(db: &Connection, board: &str) -> Vec<String> {
    let roles = access::roles(db, board);
    let mut want: BTreeMap<String, (String, String)> = BTreeMap::new();
    let rows: Vec<(String, String, String)> = db
        .prepare("SELECT bt.team_id, bt.role, tm.user_id FROM board_teams bt JOIN team_members tm ON tm.team_id = bt.team_id WHERE bt.board_id = ?")
        .and_then(|mut st| st.query_map([board], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect())
        .unwrap_or_default();
    for (team, role, user) in rows {
        if want.get(&user).is_none_or(|(r, _)| weight(&roles, &role) < weight(&roles, r)) {
            want.insert(user, (role, team));
        }
    }
    let have: Vec<(String, String, Option<String>)> = db
        .prepare("SELECT user_id, role, via FROM members WHERE board_id = ?")
        .and_then(|mut st| st.query_map([board], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect())
        .unwrap_or_default();
    let mut changed = vec![];
    for (user, role, via) in have {
        let Some(via) = via else {
            // Added in their own right: that's what counts.
            want.remove(&user);
            continue;
        };
        match want.remove(&user) {
            Some((r, t)) if r == role && via == format!("team:{t}") => {}
            Some((r, t)) => {
                db.execute("UPDATE members SET role = ?, via = ? WHERE board_id = ? AND user_id = ?", params![r, format!("team:{t}"), board, user]).ok();
                changed.push(user);
            }
            None => {
                db.execute("DELETE FROM members WHERE board_id = ? AND user_id = ? AND via IS NOT NULL", params![board, user]).ok();
                changed.push(user);
            }
        }
    }
    for (user, (role, team)) in want {
        db.execute("INSERT OR IGNORE INTO members (board_id, user_id, role, added, via) VALUES (?, ?, ?, ?, ?)", params![board, user, role, now(), format!("team:{team}")]).ok();
        changed.push(user);
    }
    changed
}

/// After a team's people change: bring each of its boards up to date, and tell everyone affected.
fn sync_team(app: &App, db: &Connection, team: &str, also: &[String]) {
    let boards = strings(db, "SELECT board_id FROM board_teams WHERE team_id = ?", [team]);
    let mut users: BTreeSet<String> = BTreeSet::new();
    for b in &boards {
        let changed = sync_board(db, b);
        if !changed.is_empty() {
            users.extend(changed);
            users.extend(db::member_ids(db, b).unwrap_or_default());
        }
    }
    if !users.is_empty() {
        app.send(Event { users: users.into_iter().collect(), kind: "reload", from: String::new(), json: "{}".into() });
    }
    tell_team(app, db, team, also);
}

/// The team's people (and `also`, and the admins, who see every team) get its news.
fn tell_team(app: &App, db: &Connection, team: &str, also: &[String]) {
    let mut users: BTreeSet<String> = strings(db, "SELECT user_id FROM team_members WHERE team_id = ?", [team]).into_iter().collect();
    users.extend(also.iter().cloned());
    users.extend(strings(db, "SELECT id FROM users WHERE is_admin = 1 AND disabled = 0", []));
    app.send(Event { users: users.into_iter().collect(), kind: "teams", from: String::new(), json: "{}".into() });
}

fn team_name(db: &Connection, team: &str) -> Option<String> {
    db.query_row("SELECT name FROM teams WHERE id = ?", [team], |r| r.get(0)).optional().ok().flatten()
}

fn in_team(db: &Connection, team: &str, user: &str) -> bool {
    db.query_row("SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?", params![team, user], |_| Ok(())).is_ok()
}

fn is_manager(db: &Connection, team: &str, user: &str) -> bool {
    db.query_row("SELECT manager FROM team_members WHERE team_id = ? AND user_id = ?", params![team, user], |r| r.get::<_, i64>(0)).is_ok_and(|m| m != 0)
}

/// A team you may change: you manage it, or you're an admin.
fn managed(db: &Connection, team: &str, user: &db::User) -> Result<String, Response> {
    let name = team_name(db, team).ok_or_else(|| err(StatusCode::NOT_FOUND, "That team is gone."))?;
    if !user.is_admin && !is_manager(db, team, &user.id) {
        return Err(err(StatusCode::FORBIDDEN, "Only the team's managers can change it."));
    }
    Ok(name)
}

/// A team as the app shows it: its people, and the boards it's on that `user` can see.
fn team_json(db: &Connection, team: &str, user: &db::User) -> Value {
    let people: Vec<Value> = db
        .prepare("SELECT u.id, u.display_name, u.username, tm.manager FROM team_members tm JOIN users u ON u.id = tm.user_id WHERE tm.team_id = ? ORDER BY tm.manager DESC, u.display_name COLLATE NOCASE")
        .and_then(|mut st| {
            st.query_map([team], |r| Ok(json!({ "userId": r.get::<_, String>(0)?, "displayName": r.get::<_, String>(1)?, "username": r.get::<_, String>(2)?, "manager": r.get::<_, i64>(3)? != 0 })))?
                .collect()
        })
        .unwrap_or_default();
    let boards: Vec<Value> = db
        .prepare("SELECT board_id, role FROM board_teams WHERE team_id = ?")
        .and_then(|mut st| st.query_map([team], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?.collect::<Result<Vec<_>, _>>())
        .unwrap_or_default()
        .into_iter()
        .filter(|(b, _)| user.is_admin || db::is_member(db, b, &user.id).unwrap_or(false))
        .map(|(b, role)| json!({ "boardId": b, "title": sharing::board_title(db, &b), "role": role }))
        .collect();
    json!({
        "id": team,
        "name": team_name(db, team).unwrap_or_default(),
        "people": people,
        "boards": boards,
        "mine": in_team(db, team, &user.id),
        "manage": user.is_admin || is_manager(db, team, &user.id),
    })
}

/// GET /api/teams: the teams you're in (an admin: every team on the server).
pub async fn list(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let ids = if user.is_admin {
        strings(&db, "SELECT id FROM teams ORDER BY name COLLATE NOCASE", [])
    } else {
        strings(&db, "SELECT t.id FROM teams t JOIN team_members tm ON tm.team_id = t.id WHERE tm.user_id = ? ORDER BY t.name COLLATE NOCASE", [&user.id])
    };
    Ok(Json(ids.iter().map(|t| team_json(&db, t, &user)).collect::<Vec<_>>()).into_response())
}

#[derive(Deserialize)]
pub struct NameReq {
    name: String,
}

fn clean_name(db: &Connection, name: &str, except: &str) -> Result<String, Response> {
    let name: String = name.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() || name.chars().count() > 60 {
        return Err(err(StatusCode::BAD_REQUEST, "Give the team a name (60 letters at most)."));
    }
    let taken = db.query_row("SELECT 1 FROM teams WHERE name = ? COLLATE NOCASE AND id != ?", params![name, except], |_| Ok(())).is_ok();
    if taken {
        return Err(err(StatusCode::CONFLICT, &format!("There's already a team called \u{201c}{name}\u{201d}.")));
    }
    Ok(social::filter(db, &name))
}

/// POST /api/teams: a new team, with you as its manager.
pub async fn create(State(app): State<App>, headers: HeaderMap, Json(req): Json<NameReq>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let name = clean_name(&db, &req.name, "")?;
    let id = random_hex(8);
    db.execute("INSERT INTO teams (id, name, created) VALUES (?, ?, ?)", params![id, name, now()]).map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
    db.execute("INSERT INTO team_members (team_id, user_id, manager, added) VALUES (?, ?, 1, ?)", params![id, user.id, now()]).ok();
    tell_team(&app, &db, &id, &[]);
    Ok(Json(team_json(&db, &id, &user)).into_response())
}

/// PATCH /api/teams/{id}: rename it.
pub async fn rename(State(app): State<App>, headers: HeaderMap, Path(team): Path<String>, Json(req): Json<NameReq>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    managed(&db, &team, &user)?;
    let name = clean_name(&db, &req.name, &team)?;
    db.execute("UPDATE teams SET name = ? WHERE id = ?", params![name, team]).ok();
    tell_team(&app, &db, &team, &[]);
    Ok(Json(team_json(&db, &team, &user)).into_response())
}

/// DELETE /api/teams/{id}: the boards it was on lose the people who were there only through it.
pub async fn remove(State(app): State<App>, headers: HeaderMap, Path(team): Path<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    managed(&db, &team, &user)?;
    let boards = strings(&db, "SELECT board_id FROM board_teams WHERE team_id = ?", [&team]);
    let people = strings(&db, "SELECT user_id FROM team_members WHERE team_id = ?", [&team]);
    db.execute("DELETE FROM teams WHERE id = ?", [&team]).ok();
    gone(&app, &db, &boards, &people);
    Ok("ok".into_response())
}

/// A team was deleted: its boards lose the people who were there only through it, and its people hear.
fn gone(app: &App, db: &Connection, boards: &[String], people: &[String]) {
    let mut users: BTreeSet<String> = BTreeSet::new();
    for b in boards {
        users.extend(sync_board(db, b));
        users.extend(db::member_ids(db, b).unwrap_or_default());
    }
    if !users.is_empty() {
        app.send(Event { users: users.into_iter().collect(), kind: "reload", from: String::new(), json: "{}".into() });
    }
    let mut told: BTreeSet<String> = people.iter().cloned().collect();
    told.extend(strings(db, "SELECT id FROM users WHERE is_admin = 1 AND disabled = 0", []));
    app.send(Event { users: told.into_iter().collect(), kind: "teams", from: String::new(), json: "{}".into() });
}

#[derive(Deserialize)]
pub struct AddReq {
    username: String,
}

/// POST /api/teams/{id}/people: a manager adds someone by username. They get the team's boards.
pub async fn add_person(State(app): State<App>, headers: HeaderMap, Path(team): Path<String>, Json(req): Json<AddReq>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let name = managed(&db, &team, &user)?;
    let (to, _) = db::user_by_name(&db, req.username.trim().trim_start_matches('@')).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "There's no one with that username."))?;
    if to.disabled {
        return Err(err(StatusCode::BAD_REQUEST, "That account is turned off."));
    }
    if in_team(&db, &team, &to.id) {
        return Err(err(StatusCode::CONFLICT, &format!("{} is already in this team.", to.display_name)));
    }
    // Someone who blocked you can't be added by you.
    if social::is_blocked(&db, &to.id, &user.id) {
        return Err(err(StatusCode::FORBIDDEN, &format!("You can't add {} to a team.", to.display_name)));
    }
    let count: i64 = db.query_row("SELECT COUNT(*) FROM team_members WHERE team_id = ?", [&team], |r| r.get(0)).unwrap_or(0);
    if count >= 500 {
        return Err(err(StatusCode::BAD_REQUEST, "A team can have 500 people at most."));
    }
    db.execute("INSERT INTO team_members (team_id, user_id, manager, added) VALUES (?, ?, 0, ?)", params![team, to.id, now()]).ok();
    social::notify(&app, &db, &to.id, "team", "", None, &user, &name);
    sync_team(&app, &db, &team, std::slice::from_ref(&to.id));
    Ok(Json(team_json(&db, &team, &user)).into_response())
}

/// DELETE /api/teams/{id}/people/{user}: a manager takes someone off, or you leave. Their team boards go.
pub async fn remove_person(State(app): State<App>, headers: HeaderMap, Path((team, person)): Path<(String, String)>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    if person != user.id {
        managed(&db, &team, &user)?;
    } else if team_name(&db, &team).is_none() {
        return Err(err(StatusCode::NOT_FOUND, "That team is gone."));
    }
    if !in_team(&db, &team, &person) {
        return Err(err(StatusCode::NOT_FOUND, "They aren't in this team."));
    }
    let managers = strings(&db, "SELECT user_id FROM team_members WHERE team_id = ? AND manager = 1", [&team]);
    let everyone: i64 = db.query_row("SELECT COUNT(*) FROM team_members WHERE team_id = ?", [&team], |r| r.get(0)).unwrap_or(0);
    if managers == [person.clone()] && everyone > 1 {
        return Err(err(StatusCode::CONFLICT, "A team needs a manager. Make someone else a manager first."));
    }
    db.execute("DELETE FROM team_members WHERE team_id = ? AND user_id = ?", params![team, person]).ok();
    if everyone <= 1 {
        // The last one out: the team goes too.
        let boards = strings(&db, "SELECT board_id FROM board_teams WHERE team_id = ?", [&team]);
        db.execute("DELETE FROM teams WHERE id = ?", [&team]).ok();
        gone(&app, &db, &boards, &[person]);
        return Ok(Json(Value::Null).into_response());
    }
    sync_team(&app, &db, &team, &[person]);
    Ok(Json(team_json(&db, &team, &user)).into_response())
}

#[derive(Deserialize)]
pub struct ManagerReq {
    manager: bool,
}

/// POST /api/teams/{id}/people/{user}: make someone a manager, or not.
pub async fn set_manager(State(app): State<App>, headers: HeaderMap, Path((team, person)): Path<(String, String)>, Json(req): Json<ManagerReq>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    managed(&db, &team, &user)?;
    if !in_team(&db, &team, &person) {
        return Err(err(StatusCode::NOT_FOUND, "They aren't in this team."));
    }
    if !req.manager {
        let managers = strings(&db, "SELECT user_id FROM team_members WHERE team_id = ? AND manager = 1", [&team]);
        if managers == [person.clone()] {
            return Err(err(StatusCode::CONFLICT, "A team needs a manager. Make someone else a manager first."));
        }
    }
    db.execute("UPDATE team_members SET manager = ? WHERE team_id = ? AND user_id = ?", params![req.manager as i64, team, person]).ok();
    tell_team(&app, &db, &team, &[]);
    Ok(Json(team_json(&db, &team, &user)).into_response())
}

// ---- Boards and teams ----

/// The teams a board is shared with: id, name, role and how many people.
pub fn board_teams(db: &Connection, board: &str) -> Vec<Value> {
    db.prepare(
        "SELECT t.id, t.name, bt.role, (SELECT COUNT(*) FROM team_members tm WHERE tm.team_id = t.id) FROM board_teams bt JOIN teams t ON t.id = bt.team_id
         WHERE bt.board_id = ? ORDER BY t.name COLLATE NOCASE",
    )
    .and_then(|mut st| st.query_map([board], |r| Ok(json!({ "id": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "role": r.get::<_, String>(2)?, "people": r.get::<_, i64>(3)? })))?.collect())
    .unwrap_or_default()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareReq {
    team_id: String,
    role: String,
}

/// POST /api/boards/{id}/teams: share the board with a team you're in (or change what the team may do).
pub async fn share(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>, Json(req): Json<ShareReq>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    db::board_owner(&db, &board).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "No such board"))?;
    let name = team_name(&db, &req.team_id).ok_or_else(|| err(StatusCode::NOT_FOUND, "That team is gone."))?;
    if !db::valid_role(&db, &board, &req.role) {
        return Err(err(StatusCode::BAD_REQUEST, "Pick what they can do."));
    }
    let was: Option<String> = db.query_row("SELECT role FROM board_teams WHERE board_id = ? AND team_id = ?", params![board, req.team_id], |r| r.get(0)).optional().ok().flatten();
    if !sharing::may_manage(&db, &board, &user, &req.role) || was.as_deref().is_some_and(|r| !sharing::may_manage(&db, &board, &user, r)) {
        return Err(err(StatusCode::FORBIDDEN, "You can't share this board with that role."));
    }
    if !user.is_admin && !in_team(&db, &req.team_id, &user.id) {
        return Err(err(StatusCode::FORBIDDEN, "You can only share boards with teams you're in."));
    }
    let before: BTreeSet<String> = db::member_ids(&db, &board).unwrap_or_default().into_iter().collect();
    db.execute(
        "INSERT INTO board_teams (board_id, team_id, role, added) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(board_id, team_id) DO UPDATE SET role = ?3",
        params![board, req.team_id, req.role, now()],
    )
    .ok();
    let changed = sync_board(&db, &board);
    // The people new to the board hear about it.
    if was.is_none() {
        for u in changed.iter().filter(|u| !before.contains(*u)) {
            social::notify(&app, &db, u, "teamBoard", &board, None, &user, &name);
        }
    }
    let mut users: BTreeSet<String> = changed.into_iter().collect();
    users.extend(db::member_ids(&db, &board).unwrap_or_default());
    app.send(Event { users: users.into_iter().collect(), kind: "reload", from: String::new(), json: "{}".into() });
    tell_team(&app, &db, &req.team_id, &[]);
    Ok(Json(board_teams(&db, &board)).into_response())
}

/// DELETE /api/boards/{id}/teams/{team}: the team's people who weren't added themselves leave the board.
pub async fn unshare(State(app): State<App>, headers: HeaderMap, Path((board, team)): Path<(String, String)>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    let role: String = db
        .query_row("SELECT role FROM board_teams WHERE board_id = ? AND team_id = ?", params![board, team], |r| r.get(0))
        .optional()
        .ok()
        .flatten()
        .ok_or_else(|| err(StatusCode::NOT_FOUND, "That team isn't on this board."))?;
    if !sharing::may_manage(&db, &board, &user, &role) {
        return Err(err(StatusCode::FORBIDDEN, "You can't take that team off this board."));
    }
    let before = db::member_ids(&db, &board).unwrap_or_default();
    db.execute("DELETE FROM board_teams WHERE board_id = ? AND team_id = ?", params![board, team]).ok();
    sync_board(&db, &board);
    app.send(Event { users: before, kind: "reload", from: String::new(), json: "{}".into() });
    tell_team(&app, &db, &team, &[]);
    Ok(Json(board_teams(&db, &board)).into_response())
}
