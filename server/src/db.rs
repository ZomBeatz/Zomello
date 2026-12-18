//! Storage: one SQLite file (`zomello.db` in the data folder).
//!
//! Boards, buckets (lists) and cards are kept as the same JSON the app uses, one row each, so the
//! web app's data model stays the single source of truth. The server adds what it alone decides:
//! who owns a board, who's a member, accounts and sessions.

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

pub fn open(path: &std::path::Path) -> rusqlite::Result<Connection> {
    let db = Connection::open(path)?;
    db.execute_batch(
        // A new database gives back the room deleted things leave a few megabytes at a time (storage::compact).
        "PRAGMA auto_vacuum = INCREMENTAL;
         PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )?;
    migrate(&db)?;
    Ok(db)
}

/// A read-only connection of its own, for jobs that read a lot (the daily file check, calendar feeds): the
/// database lets it read while the server's own connection carries on, so nobody waits for them.
pub fn reader(data_dir: &std::path::Path) -> rusqlite::Result<Connection> {
    use rusqlite::OpenFlags;
    let db = Connection::open_with_flags(data_dir.join("zomello.db"), OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    Ok(db)
}

fn migrate(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS users (
           id TEXT PRIMARY KEY,
           username TEXT NOT NULL UNIQUE COLLATE NOCASE,
           display_name TEXT NOT NULL,
           pass_hash TEXT NOT NULL,
           is_admin INTEGER NOT NULL DEFAULT 0,
           disabled INTEGER NOT NULL DEFAULT 0,
           created INTEGER NOT NULL,
           last_login INTEGER
         );
         CREATE TABLE IF NOT EXISTS sessions (
           token_hash TEXT PRIMARY KEY,
           user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           created INTEGER NOT NULL,
           last_seen INTEGER NOT NULL,
           agent TEXT
         );
         CREATE TABLE IF NOT EXISTS boards (
           id TEXT PRIMARY KEY,
           owner_id TEXT NOT NULL REFERENCES users(id),
           data TEXT NOT NULL,
           updated INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS members (
           board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
           user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           role TEXT NOT NULL,
           added INTEGER NOT NULL,
           PRIMARY KEY (board_id, user_id)
         );
         CREATE INDEX IF NOT EXISTS members_by_user ON members(user_id);
         CREATE TABLE IF NOT EXISTS invites (
           id TEXT PRIMARY KEY,
           board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
           from_user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           to_user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           created INTEGER NOT NULL,
           UNIQUE (board_id, to_user)
         );
         CREATE TABLE IF NOT EXISTS lists (
           id TEXT PRIMARY KEY,
           board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
           data TEXT NOT NULL,
           updated INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS lists_by_board ON lists(board_id);
         CREATE TABLE IF NOT EXISTS cards (
           id TEXT PRIMARY KEY,
           board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
           data TEXT NOT NULL,
           updated INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS cards_by_board ON cards(board_id);
         CREATE TABLE IF NOT EXISTS user_docs (
           user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
           data TEXT NOT NULL,
           updated INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS calendar_links (
           token_hash TEXT PRIMARY KEY,
           user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
           created INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS attachments (
           rel TEXT PRIMARY KEY,
           uploader TEXT,
           created INTEGER NOT NULL
         );
         -- 0.7.0: permission styles, chat, the inbox, and keeping it friendly.
         CREATE TABLE IF NOT EXISTS board_opts (
           board_id TEXT PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
           style TEXT NOT NULL DEFAULT 'simple',
           roles TEXT NOT NULL DEFAULT '[]',
           chat INTEGER NOT NULL DEFAULT 0
         );
         CREATE TABLE IF NOT EXISTS messages (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
           user_id TEXT NOT NULL,
           author TEXT NOT NULL,
           text TEXT NOT NULL,
           files TEXT NOT NULL DEFAULT '[]',
           reply_to INTEGER,
           created INTEGER NOT NULL,
           edited INTEGER
         );
         CREATE INDEX IF NOT EXISTS messages_by_board ON messages(board_id, id);
         CREATE TABLE IF NOT EXISTS reactions (
           message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
           user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           emoji TEXT NOT NULL,
           PRIMARY KEY (message_id, user_id, emoji)
         );
         CREATE TABLE IF NOT EXISTS chat_reads (
           board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
           user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           last_read INTEGER NOT NULL,
           PRIMARY KEY (board_id, user_id)
         );
         CREATE TABLE IF NOT EXISTS inbox (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           kind TEXT NOT NULL,
           board_id TEXT REFERENCES boards(id) ON DELETE CASCADE,
           card_id TEXT,
           from_user TEXT,
           from_name TEXT NOT NULL,
           text TEXT NOT NULL DEFAULT '',
           created INTEGER NOT NULL,
           seen INTEGER NOT NULL DEFAULT 0
         );
         CREATE INDEX IF NOT EXISTS inbox_by_user ON inbox(user_id, id);
         CREATE TABLE IF NOT EXISTS watching (
           user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
           PRIMARY KEY (user_id, card_id)
         );
         CREATE TABLE IF NOT EXISTS blocks (
           user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           PRIMARY KEY (user_id, blocked_id)
         );
         CREATE TABLE IF NOT EXISTS reports (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           reporter TEXT NOT NULL,
           kind TEXT NOT NULL,
           board_id TEXT,
           card_id TEXT,
           target_id TEXT NOT NULL,
           about_user TEXT,
           about_name TEXT NOT NULL,
           text TEXT NOT NULL,
           reason TEXT NOT NULL,
           created INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS forms (
           board_id TEXT PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
           token TEXT NOT NULL UNIQUE,
           data TEXT NOT NULL
         );
         -- 0.7.1: sign-in links (an admin adds someone or resets a password; they pick their own).
         CREATE TABLE IF NOT EXISTS account_links (
           token_hash TEXT PRIMARY KEY,
           user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           expires INTEGER NOT NULL,
           created INTEGER NOT NULL
         );",
    )?;
    // 0.7.0: which version of the house rules someone agreed to.
    let has_agreed: bool = db.query_row("SELECT COUNT(*) FROM pragma_table_info('users') WHERE name = 'agreed'", [], |r| r.get::<_, i64>(0))? > 0;
    if !has_agreed {
        db.execute("ALTER TABLE users ADD COLUMN agreed INTEGER NOT NULL DEFAULT 0", [])?;
    }
    db.execute("INSERT OR IGNORE INTO meta (key, value) VALUES ('schema', '1')", [])?;
    // 0.6.2: an invitation says what the person may do ("member" edits, "check", "view").
    let has_role: bool = db.query_row("SELECT COUNT(*) FROM pragma_table_info('invites') WHERE name = 'role'", [], |r| r.get::<_, i64>(0))? > 0;
    if !has_role {
        db.execute("ALTER TABLE invites ADD COLUMN role TEXT NOT NULL DEFAULT 'member'", [])?;
    }
    // 0.7.1: teams, and boards open to everyone on the server.
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS teams (
           id TEXT PRIMARY KEY,
           name TEXT NOT NULL,
           created INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS team_members (
           team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
           user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           manager INTEGER NOT NULL DEFAULT 0,
           added INTEGER NOT NULL,
           PRIMARY KEY (team_id, user_id)
         );
         CREATE INDEX IF NOT EXISTS team_members_by_user ON team_members(user_id);
         CREATE TABLE IF NOT EXISTS board_teams (
           board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
           team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
           role TEXT NOT NULL,
           added INTEGER NOT NULL,
           PRIMARY KEY (board_id, team_id)
         );
         CREATE INDEX IF NOT EXISTS board_teams_by_team ON board_teams(team_id);",
    )?;
    let has = |table: &str, col: &str| -> rusqlite::Result<bool> {
        Ok(db.query_row(&format!("SELECT COUNT(*) FROM pragma_table_info('{table}') WHERE name = ?"), [col], |r| r.get::<_, i64>(0))? > 0)
    };
    // Someone on a board through a team: "team:<id>". Nothing: added in their own right.
    if !has("members", "via")? {
        db.execute("ALTER TABLE members ADD COLUMN via TEXT", [])?;
    }
    // A read-only link anyone can open without an account (/p/<token>). Nothing: no link.
    if !has("board_opts", "public")? {
        db.execute("ALTER TABLE board_opts ADD COLUMN public TEXT", [])?;
        db.execute("CREATE UNIQUE INDEX IF NOT EXISTS board_opts_public ON board_opts(public)", [])?;
    }
    // A board everyone on the server can join, and the role they get. Nothing: not open.
    if !has("board_opts", "open")? {
        db.execute("ALTER TABLE board_opts ADD COLUMN open TEXT", [])?;
    }
    // Profiles: a picture (an upload), a color for the round initials, and a line about yourself.
    for col in ["avatar", "color", "about"] {
        if !has("users", col)? {
            db.execute(&format!("ALTER TABLE users ADD COLUMN {col} TEXT"), [])?;
        }
    }
    // Storage: a fingerprint per file (the same file is kept once), and files nothing uses since when.
    if !has("attachments", "hash")? {
        db.execute("ALTER TABLE attachments ADD COLUMN hash TEXT", [])?;
    }
    db.execute_batch(
        "CREATE INDEX IF NOT EXISTS attachments_by_hash ON attachments(hash);
         CREATE TABLE IF NOT EXISTS unused_files (dir TEXT PRIMARY KEY, since INTEGER NOT NULL);",
    )?;
    // 0.7.7: two-step sign-in (totp.rs).
    crate::totp::migrate(db)?;
    crate::api::migrate(db)?;
    // Devices that get notifications while Zomello is closed (push.rs): one per session, gone with it.
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS push_devices (
           id TEXT PRIMARY KEY,
           session_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
           user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           kind TEXT NOT NULL,
           token TEXT NOT NULL,
           secret TEXT NOT NULL,
           tz INTEGER NOT NULL DEFAULT 0,
           lines TEXT NOT NULL DEFAULT '{}',
           created INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS push_devices_by_user ON push_devices(user_id);
         CREATE INDEX IF NOT EXISTS push_devices_by_session ON push_devices(session_hash);",
    )?;
    // 0.7.2: whoever makes a card follows it. Once, for cards made before: the maker named in the card's
    // "created" entry, when they're on its board.
    if db.execute("INSERT OR IGNORE INTO meta (key, value) VALUES ('makersFollow', '1')", [])? > 0 {
        db.execute(
            "INSERT OR IGNORE INTO watching (user_id, card_id)
             SELECT m.user_id, c.id FROM cards c, json_each(c.data, '$.activity') a
             JOIN members m ON m.board_id = c.board_id JOIN users u ON u.id = m.user_id
             WHERE json_extract(a.value, '$.kind') = 'created' AND json_extract(a.value, '$.by') = u.display_name",
            [],
        )?;
    }
    Ok(())
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub is_admin: bool,
    pub disabled: bool,
    pub created: i64,
    pub last_login: Option<i64>,
}

const USER_COLS: &str = "id, username, display_name, is_admin, disabled, created, last_login";

/// What everyone on the server sees about someone, besides their name.
pub fn profile(db: &Connection, user: &str) -> Value {
    db.query_row("SELECT avatar, color, about FROM users WHERE id = ?", [user], |r| {
        Ok(serde_json::json!({ "avatar": r.get::<_, Option<String>>(0)?, "color": r.get::<_, Option<String>>(1)?, "about": r.get::<_, Option<String>>(2)?.unwrap_or_default() }))
    })
    .unwrap_or_else(|_| serde_json::json!({ "avatar": null, "color": null, "about": "" }))
}

fn row_user(r: &rusqlite::Row) -> rusqlite::Result<User> {
    Ok(User {
        id: r.get(0)?,
        username: r.get(1)?,
        display_name: r.get(2)?,
        is_admin: r.get::<_, i64>(3)? != 0,
        disabled: r.get::<_, i64>(4)? != 0,
        created: r.get(5)?,
        last_login: r.get(6)?,
    })
}

pub fn user_by_id(db: &Connection, id: &str) -> rusqlite::Result<Option<User>> {
    db.query_row(&format!("SELECT {USER_COLS} FROM users WHERE id = ?"), [id], row_user).optional()
}

pub fn user_by_name(db: &Connection, username: &str) -> rusqlite::Result<Option<(User, String)>> {
    db.query_row(&format!("SELECT {USER_COLS}, pass_hash FROM users WHERE username = ?"), [username], |r| {
        Ok((row_user(r)?, r.get(7)?))
    })
    .optional()
}

pub fn all_users(db: &Connection) -> rusqlite::Result<Vec<User>> {
    let mut st = db.prepare(&format!("SELECT {USER_COLS} FROM users ORDER BY display_name COLLATE NOCASE"))?;
    let rows = st.query_map([], row_user)?;
    rows.collect()
}

pub fn user_count(db: &Connection) -> rusqlite::Result<i64> {
    db.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))
}

pub fn is_member(db: &Connection, board: &str, user: &str) -> rusqlite::Result<bool> {
    db.query_row("SELECT 1 FROM members WHERE board_id = ? AND user_id = ?", params![board, user], |_| Ok(()))
        .optional()
        .map(|o| o.is_some())
}

/// What someone may do on a board: "owner", "member" (anything), "check" or "view". None = not on it.
pub fn role_of(db: &Connection, board: &str, user: &str) -> Option<String> {
    db.query_row("SELECT role FROM members WHERE board_id = ? AND user_id = ?", params![board, user], |r| r.get(0)).optional().ok().flatten()
}

/// A role someone can be given on this board: the simple levels, or one of its own roles.
pub fn valid_role(db: &Connection, board: &str, role: &str) -> bool {
    match role.strip_prefix("r:") {
        Some(id) => crate::access::roles(db, board).iter().any(|r| r["id"] == id),
        None => matches!(role, "member" | "check" | "view"),
    }
}

pub fn meta(db: &Connection, key: &str) -> Option<String> {
    db.query_row("SELECT value FROM meta WHERE key = ?", [key], |r| r.get(0)).optional().ok().flatten()
}

pub fn set_meta(db: &Connection, key: &str, value: &str) {
    db.execute("INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2", params![key, value]).ok();
}

pub fn board_owner(db: &Connection, board: &str) -> rusqlite::Result<Option<String>> {
    db.query_row("SELECT owner_id FROM boards WHERE id = ?", [board], |r| r.get(0)).optional()
}

/// Everyone who can see a board.
pub fn member_ids(db: &Connection, board: &str) -> rusqlite::Result<Vec<String>> {
    let mut st = db.prepare("SELECT user_id FROM members WHERE board_id = ?")?;
    let rows = st.query_map([board], |r| r.get(0))?;
    rows.collect()
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Member {
    pub user_id: String,
    pub display_name: String,
    pub username: String,
    pub role: String,
    /// The team they're on the board through, if they weren't added themselves.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub team: Option<String>,
}

pub fn members(db: &Connection, board: &str) -> rusqlite::Result<Vec<Member>> {
    let mut st = db.prepare(
        "SELECT m.user_id, u.display_name, u.username, m.role, m.via FROM members m JOIN users u ON u.id = m.user_id
         WHERE m.board_id = ? ORDER BY (m.role = 'owner') DESC, u.display_name COLLATE NOCASE",
    )?;
    let rows = st.query_map([board], |r| {
        let via: Option<String> = r.get(4)?;
        Ok(Member { user_id: r.get(0)?, display_name: r.get(1)?, username: r.get(2)?, role: r.get(3)?, team: via.and_then(|v| v.strip_prefix("team:").map(str::to_string)) })
    })?;
    rows.collect()
}

/// The team someone is on a board through (None: they were added themselves, or aren't on it).
pub fn via_team(db: &Connection, board: &str, user: &str) -> Option<String> {
    db.query_row("SELECT via FROM members WHERE board_id = ? AND user_id = ?", params![board, user], |r| r.get::<_, Option<String>>(0))
        .optional()
        .ok()
        .flatten()
        .flatten()
        .and_then(|v| v.strip_prefix("team:").map(str::to_string))
}
