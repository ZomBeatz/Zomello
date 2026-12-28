//! Zomello Server: Zomello for several people on one server (home server, NAS, Raspberry Pi, VPS).
//!
//! People sign in with their own accounts, make their own boards, and share boards with each other.
//! Admins manage accounts and boards from the app's Admin page. Data lives in one folder: a SQLite
//! database plus attached files.
//!
//! Settings come from environment variables (handy in Docker), or from `settings.env` in the data folder:
//!   ZOMELLO_DATA        data folder (default: Windows C:\ProgramData\Zomello Server, macOS ~/Library/Application
//!                       Support/Zomello Server, Linux ~/.local/share/zomello-server)
//!   ZOMELLO_PORT        port (default 7311)
//!   ZOMELLO_BIND        address to listen on (default 0.0.0.0)
//!   ZOMELLO_TLS         off (default; e.g. behind Caddy) | files | self
//!   ZOMELLO_TLS_CERT / ZOMELLO_TLS_KEY   PEM files for `files`
//!   ZOMELLO_HOSTS       extra names / addresses for the `self` certificate (comma-separated)
//!   ZOMELLO_PUBLIC_URL  the address people use, shown in the admin page
//!   ZOMELLO_NAME        the name the app shows for this server (default "Zomello on <computer name>")
//!   ZOMELLO_DISCOVERY   on/off: announce this server on the local network (default on; off in Docker)
//!   ZOMELLO_MAX_UPLOAD_MB  the largest file someone can attach, in MB (default 512)
//!   ZOMELLO_LOCAL_CALENDARS  on: calendar feeds may be on the home network (default off: internet addresses only)
//!   ZOMELLO_PUSH_RELAY  off: no notifications to phones while Zomello is closed (browsers still get them);
//!                       or another relay's address (default https://push.zombeatzmedia.com)
//!
//! Commands (e.g. `docker exec zomello zomello-server reset-password alice`):
//!   zomello-server                          run the server
//!   zomello-server reset-password <user>    set a new password (prompts, or reads ZOMELLO_PASSWORD)
//!   zomello-server turn-off-2fa <user>      turn off someone's two-step sign-in (lost phone and backup codes)
//!   zomello-server create-admin <user>      add an admin account (same password prompt)
//!   zomello-server restore <backup>         put a backup back (stop the server first); a daily backup's name
//!                                           or a path, .db or .db.gz; the database it replaces is kept
//!   zomello-server health                   exit 0 if the server on ZOMELLO_PORT answers (Docker health check)
//!   zomello-server install                  start with the computer (Windows startup task, macOS LaunchAgent,
//!                                           Linux systemd service), and start now
//!   zomello-server uninstall                stop starting with the computer (data stays)
//!   zomello-server relay                    ZomBeatz Media's push relay for phones' notifications (relay.rs)

mod access;
mod admin;
mod auth;
mod calendar;
mod api;
mod chat;
mod db;
mod discovery;
mod feed;
mod platform;
mod files;
mod forms;
mod net;
mod push;
mod relay;
mod sharing;
mod storage;
mod social;
mod sync;
mod teams;
mod tls;
mod totp;
#[cfg(test)]
mod tests;

use axum::{
    extract::{DefaultBodyLimit, Request},
    http::{header, Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, patch, post},
    Json, Router,
};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::broadcast;

pub struct Config {
    pub data_dir: PathBuf,
    pub port: u16,
    pub bind: String,
    pub tls: bool,
    /// https with Zomello's own certificate authority (devices install it from /zomello-ca.crt).
    pub self_cert: bool,
    pub public_url: Option<String>,
}

/// Something that happened, for the people listed in `users` (live updates).
#[derive(Clone)]
pub struct Event {
    pub users: Vec<String>,
    /// "ops" | "user" | "reload" | "invites" | "chat" | "inbox" | "signout"
    pub kind: &'static str,
    /// The browser tab that caused it (it already has the change).
    pub from: String,
    pub json: String,
}

pub struct AppInner {
    pub db: Mutex<rusqlite::Connection>,
    pub config: Config,
    pub tx: broadcast::Sender<Event>,
    /// Wrong passwords in a row per account (and when the last was), for the sign-in limit.
    pub fails: Mutex<HashMap<String, (u32, Instant)>>,
    /// While there's no account yet: the code that making the first (admin) account needs.
    pub setup_code: Option<String>,
    /// The largest attached file, in bytes.
    pub max_upload: u64,
}
pub type App = Arc<AppInner>;

impl AppInner {
    pub fn send(&self, e: Event) {
        let _ = self.tx.send(e);
    }
}

pub type ApiResult = Result<Response, ApiError>;

/// An error answer ("This board isn't yours"). It's kept in a box, so every result that might be one stays
/// small (an answer itself is big).
pub struct ApiError(Box<Response>);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        *self.0
    }
}

impl From<Response> for ApiError {
    fn from(r: Response) -> Self {
        ApiError(Box::new(r))
    }
}

pub fn err(status: StatusCode, msg: &str) -> ApiError {
    // A full disk: nothing already saved is harmed (each change is saved whole or not at all), but say it plainly.
    if status == StatusCode::INTERNAL_SERVER_ERROR && out_of_space(msg) {
        eprintln!("out of space: {msg}");
        return (StatusCode::INSUFFICIENT_STORAGE, Json(serde_json::json!({ "error": OUT_OF_SPACE }))).into_response().into();
    }
    (status, Json(serde_json::json!({ "error": msg }))).into_response().into()
}

pub const OUT_OF_SPACE: &str = "The server is out of space, so this wasn't saved. Ask whoever runs it to free some up.";

/// The error text of a full disk, from SQLite or the system.
pub fn out_of_space(msg: &str) -> bool {
    let m = msg.to_lowercase();
    m.contains("disk is full") || m.contains("no space left") || m.contains("storage full") || m.contains("not enough space")
}

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

pub fn random_hex(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    getrandom::fill(&mut b).expect("system random source");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn sha256_hex(s: &str) -> String {
    Sha256::digest(s.as_bytes()).iter().map(|x| format!("{x:02x}")).collect()
}

/// Days since 1970-01-01 → (year, month, day).
pub fn civil_from_days(z: i64) -> (i32, u8, u8) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u8;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u8;
    ((yoe + era * 400 + i64::from(m <= 2)) as i32, m, d)
}

/// "2026-10-14" (UTC).
pub fn today() -> String {
    let (y, m, d) = civil_from_days(now() / 86_400);
    format!("{y}-{m:02}-{d:02}")
}

/// "20261014-153012" (UTC), for file names.
pub fn stamp() -> String {
    let t = now();
    let (y, m, d) = civil_from_days(t / 86_400);
    let s = t % 86_400;
    format!("{y}{m:02}{d:02}-{:02}{:02}{:02}", s / 3600, s % 3600 / 60, s % 60)
}

/// Settings from `settings.env` in the data folder (environment variables win).
static FILE_SETTINGS: std::sync::OnceLock<Vec<(String, String)>> = std::sync::OnceLock::new();

fn env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .or_else(|| FILE_SETTINGS.get()?.iter().find(|(k, _)| k == name).map(|(_, v)| v.clone()))
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// State-changing requests must come from this site's own pages (a simple guard against other
/// sites submitting forms or scripts on a signed-in person's behalf).
async fn same_origin(req: Request, next: Next) -> Response {
    // A form's JSON route is meant for other sites: it takes no sign-in, so there's nothing to borrow.
    // So is /api/v1: it only takes access keys, never a sign-in cookie.
    let path = req.uri().path();
    let open = path.starts_with("/form/") && (path.ends_with("/json") || path.ends_with("/info")) || path == "/api/v1" || path.starts_with("/api/v1/");
    if req.method() != Method::GET && req.method() != Method::HEAD && !open {
        if let Some(origin) = req.headers().get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
            let host = req.headers().get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("");
            let origin_host = origin.split("://").nth(1).unwrap_or(origin);
            let fwd = req.headers().get("x-forwarded-host").and_then(|v| v.to_str().ok());
            if origin_host != host && Some(origin_host) != fwd {
                return err(StatusCode::FORBIDDEN, "Requests from other sites aren't allowed.").into_response();
            }
        }
    }
    next.run(req).await
}

fn router(app: App) -> Router {
    Router::new()
        .route("/api/session", get(auth::session))
        .route("/api/setup", post(auth::setup))
        .route("/api/login", post(auth::login))
        .route("/api/join", post(auth::join))
        .route("/api/admin/join", get(auth::get_join).post(auth::set_join))
        .route("/api/logout", post(auth::logout))
        .route("/api/me/password", post(auth::change_password))
        .route("/api/me/2fa", get(totp::status).delete(totp::remove))
        .route("/api/me/2fa/start", post(totp::start))
        .route("/api/me/2fa/confirm", post(totp::confirm))
        .route("/api/me/2fa/backup", post(totp::new_backup))
        .route("/api/me/profile", post(auth::update_profile))
        .route("/api/me/sessions", get(auth::my_sessions))
        .route("/api/me/sessions/others", post(auth::sign_out_others))
        .route("/api/me/sessions/{id}", delete(auth::sign_out_one))
        .route("/api/account-link/{token}", get(auth::account_link_info).post(auth::use_account_link))
        .route("/api/me/push", get(push::status).post(push::sign_up).delete(push::sign_off))
        .route("/api/me/push/test", post(push::test))
        .route("/api/me/calendar-link", get(feed::status).post(feed::create).delete(feed::remove))
        .route("/calendar/{file}", get(feed::calendar))
        .route("/api/data", get(sync::data))
        .route("/api/sync", post(sync::sync))
        .route("/api/events", get(sync::events))
        .route("/api/users", get(sync::directory))
        .route("/api/boards/{id}/sharing", get(sharing::sharing))
        .route("/api/boards/{id}/invite", post(sharing::invite))
        .route("/api/boards/{id}/members/{user}", delete(sharing::remove_member).post(sharing::set_role))
        .route("/api/boards/{id}/leave", post(sharing::leave))
        .route("/api/boards/{id}/transfer", post(sharing::transfer))
        .route("/api/boards/{id}/open", post(sharing::set_open))
        .route("/api/boards/{id}/join", post(sharing::join))
        .route("/api/boards/{id}/teams", post(teams::share))
        .route("/api/boards/{id}/teams/{team}", delete(teams::unshare))
        .route("/api/open-boards", get(sharing::open_boards))
        .route("/api/boards/{id}/public", post(sharing::set_public))
        .route("/api/public/{token}", get(sharing::public))
        .route("/api/teams", get(teams::list).post(teams::create))
        .route("/api/teams/{id}", patch(teams::rename).delete(teams::remove))
        .route("/api/teams/{id}/people", post(teams::add_person))
        .route("/api/teams/{id}/people/{user}", delete(teams::remove_person).post(teams::set_manager))
        .route("/api/boards/{id}/options", post(chat::options))
        .route("/api/boards/{id}/chat", get(chat::list).post(chat::post))
        .route("/api/boards/{id}/chat/read", post(chat::read))
        .route("/api/boards/{id}/form", get(forms::get_form).post(forms::set_form).delete(forms::remove_form))
        .route("/api/chat/{id}", patch(chat::edit).delete(chat::remove))
        .route("/api/chat/{id}/react", post(chat::react))
        .route("/api/social", get(social::social))
        .route("/api/me/agree", post(social::agree))
        .route("/api/inbox/seen", post(social::seen))
        .route("/api/cards/{id}/watch", post(social::watch))
        .route("/api/users/{id}/block", post(social::block))
        .route("/api/report", post(social::report))
        .route("/api/admin/safety", get(social::safety).post(social::set_safety))
        .route("/api/admin/reports/{id}/{action}", post(social::resolve))
        .route("/form/{token}", get(forms::show_form).post(forms::send_form).layer(DefaultBodyLimit::max(forms::BODY_LIMIT)))
        .route("/form/{token}/logo", get(forms::logo))
        .route("/api/keys", get(api::list).post(api::create_key))
        .route("/api/keys/{id}", patch(api::update_key).delete(api::delete_key))
        .route("/api/keys/{id}/log", get(api::key_log))
        .route("/api/admin/api-keys", post(api::set_policy))
        .merge(
            Router::new()
                .route("/api/v1", get(api::me))
                .route("/api/v1/boards/{id}", get(api::board))
                .route("/api/v1/boards/{id}/cards", get(api::cards).post(api::create))
                .route("/api/v1/cards/{id}", get(api::card).patch(api::update).delete(api::remove))
                .route("/api/v1/cards/{id}/comments", post(api::comment))
                .route("/api/v1/{*rest}", axum::routing::any(|| async { err(StatusCode::NOT_FOUND, "No such API route.").into_response() }))
                .route_layer(middleware::from_fn_with_state(app.clone(), api::gate)),
        )
        .route("/form/{token}/info", get(forms::form_info).options(forms::form_preflight))
        .route("/form/{token}/json", post(forms::send_json).options(forms::form_preflight).layer(DefaultBodyLimit::max(forms::JSON_LIMIT)))
        .route("/api/invites", get(sharing::my_invites))
        .route("/api/invites/{id}", delete(sharing::cancel_invite))
        .route("/api/invites/{id}/{answer}", post(sharing::answer_invite))
        .route("/api/admin/users", get(admin::users).post(admin::create_user))
        .route("/api/admin/users/{id}", patch(admin::update_user).delete(admin::delete_user))
        .route("/api/admin/users/{id}/sessions", get(admin::sessions))
        .route("/api/admin/users/{id}/link", post(admin::sign_in_link))
        .route("/api/admin/boards", get(admin::boards))
        .route("/api/admin/boards/{id}", patch(admin::set_board_owner).delete(admin::delete_board))
        .route("/api/admin/boards/{id}/members", post(admin::add_member))
        .route("/api/admin/info", get(admin::info))
        .route("/api/admin/backup", get(admin::backup))
        .route("/api/admin/storage", get(storage::info).post(storage::set))
        .route("/api/admin/push", get(push::admin_info).post(push::admin_set))
        .route("/api/admin/storage/clean", post(storage::clean))
        // Files are written to disk as they arrive, so a big one doesn't need that much memory.
        .route("/api/attachment", post(files::upload).layer(DefaultBodyLimit::disable()))
        .route("/api/file/{*rel}", get(files::file))
        .route("/api/calendar/{board}/{feed}", get(files::calendar))
        .route("/api/import/trello/{id}", get(files::trello))
        .route("/zomello-ca.crt", get(tls::ca_cert))
        .fallback(get(files::web))
        .layer(middleware::from_fn(same_origin))
        // Everything else is small (a big board's changes are a few MB at most).
        .layer(DefaultBodyLimit::max(32 * 1024 * 1024))
        .with_state(app)
}

/// Keep a daily copy of the database (last 14 kept) in the data folder's `backups`, then tidy up (see storage.rs).
async fn daily_backups(app: App) {
    loop {
        let name = format!("zomello-{}.db", today());
        if !app.config.data_dir.join("backups").join(&name).exists() {
            match admin::snapshot(&app, &name) {
                Ok(_) => {
                    let mut daily: Vec<String> = admin::list_backups(&app)
                        .into_iter()
                        .filter_map(|b| b["name"].as_str().map(str::to_string))
                        .filter(|n| n.starts_with("zomello-2"))
                        .collect();
                    daily.sort();
                    while daily.len() > 14 {
                        let old = daily.remove(0);
                        let _ = std::fs::remove_file(app.config.data_dir.join("backups").join(old));
                    }
                    storage::daily(&app).await;
                }
                Err(e) => eprintln!("backup failed: {e}"),
            }
        }
        tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
    }
}

fn read_password() -> String {
    if let Some(p) = env("ZOMELLO_PASSWORD") {
        return p;
    }
    eprint!("New password (at least 8 characters): ");
    let mut s = String::new();
    std::io::stdin().read_line(&mut s).ok();
    s.trim_end_matches(['\r', '\n']).to_string()
}

fn command(conn: &rusqlite::Connection, args: &[String]) -> bool {
    match args.first().map(String::as_str) {
        Some("reset-password") => {
            let Some(user) = args.get(1) else {
                eprintln!("usage: zomello-server reset-password <username>");
                std::process::exit(2)
            };
            let pw = read_password();
            if pw.chars().count() < 8 {
                eprintln!("Use at least 8 characters.");
                std::process::exit(2);
            }
            let n = conn
                .execute("UPDATE users SET pass_hash = ?, disabled = 0 WHERE username = ?", rusqlite::params![auth::hash_password(&pw), user.to_lowercase()])
                .unwrap_or(0);
            conn.execute("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE username = ?)", [user.to_lowercase()]).ok();
            if n == 0 {
                eprintln!("No user named {user}.");
                std::process::exit(1);
            }
            println!("Password changed for {user}.");
            true
        }
        Some("turn-off-2fa") => {
            let Some(user) = args.get(1) else {
                eprintln!("usage: zomello-server turn-off-2fa <username>");
                std::process::exit(2)
            };
            let id: Option<String> = conn.query_row("SELECT id FROM users WHERE username = ?", [user.to_lowercase()], |r| r.get(0)).ok();
            let Some(id) = id else {
                eprintln!("No user named {user}.");
                std::process::exit(1);
            };
            totp::turn_off(conn, &id);
            println!("Two-step sign-in is off for {user}. They sign in with their password alone and can turn it on again in Settings.");
            true
        }
        Some("create-admin") => {
            let Some(user) = args.get(1) else {
                eprintln!("usage: zomello-server create-admin <username>");
                std::process::exit(2)
            };
            let pw = read_password();
            if pw.chars().count() < 8 {
                eprintln!("Use at least 8 characters.");
                std::process::exit(2);
            }
            let r = conn.execute(
                "INSERT INTO users (id, username, display_name, pass_hash, is_admin, created) VALUES (?, ?, ?, ?, 1, ?)",
                rusqlite::params![random_hex(12), user.to_lowercase(), user, auth::hash_password(&pw), now()],
            );
            match r {
                Ok(_) => println!("Admin {user} created."),
                Err(e) => {
                    eprintln!("Couldn't create {user}: {e}");
                    std::process::exit(1);
                }
            }
            true
        }
        Some(other) => {
            eprintln!("Unknown command: {other}. Commands: install, uninstall, reset-password <user>, turn-off-2fa <user>, create-admin <user>, restore <backup>, health.");
            std::process::exit(2);
        }
        None => false,
    }
}

/// `zomello-server health`: ask the running server for its session page over plain http (the port
/// answers http even when https is on), so the container needs no curl or shell.
fn health() -> ! {
    let port = env("ZOMELLO_PORT").and_then(|p| p.parse::<u16>().ok()).unwrap_or(7311);
    std::process::exit(if server_answers(port) { 0 } else { 1 })
}

fn server_answers(port: u16) -> bool {
    use std::io::{Read, Write};
    (|| {
        let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).ok()?;
        s.set_read_timeout(Some(std::time::Duration::from_secs(5))).ok()?;
        s.write_all(b"GET /api/session HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n").ok()?;
        let mut head = [0u8; 12];
        s.read_exact(&mut head).ok()?;
        Some(head.ends_with(b"200"))
    })()
    .unwrap_or(false)
}

/// Whether a running server has the database open (a second Zomello Server in another container, say).
fn database_in_use(path: &std::path::Path) -> bool {
    let Ok(db) = rusqlite::Connection::open(path) else { return false };
    // A server holds the file open: taking it for ourselves alone fails right away.
    match db.execute_batch("PRAGMA busy_timeout = 0; PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT;") {
        Err(rusqlite::Error::SqliteFailure(e, _)) => matches!(e.code, rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked),
        _ => false,
    }
}

/// `zomello-server restore <backup>`: put a backup back, with the server stopped. Takes a daily backup's
/// name or any path, packed (.db.gz) or not. The database it replaces is kept in `backups`.
fn restore(data_dir: &std::path::Path, port: u16, file: Option<&String>) -> bool {
    use std::io::Read;
    let backups = data_dir.join("backups");
    let Some(file) = file else {
        eprintln!("usage: zomello-server restore <backup>   (stop the server first)");
        let mut names: Vec<String> = admin::backup_names(&backups);
        names.sort();
        if !names.is_empty() {
            eprintln!("Backups in {}:", backups.display());
        }
        for n in names.iter().rev() {
            eprintln!("  {n}");
        }
        return false;
    };
    let db_path = data_dir.join("zomello.db");
    if server_answers(port) || (db_path.exists() && database_in_use(&db_path)) {
        eprintln!("Zomello Server is running. Stop it first, then run this again.");
        return false;
    }
    let Some(src) = [PathBuf::from(file), backups.join(file)].into_iter().find(|p| p.is_file()) else {
        eprintln!("Can't find {file} (looked in {} too).", backups.display());
        return false;
    };
    let part = data_dir.join("zomello.db.restoring");
    let copied = (|| -> std::io::Result<()> {
        let input = std::fs::File::open(&src)?;
        let mut out = std::fs::File::create(&part)?;
        if src.extension().is_some_and(|e| e == "gz") {
            std::io::copy(&mut flate2::read::GzDecoder::new(input), &mut out)?;
        } else {
            std::io::copy(&mut std::io::BufReader::new(input), &mut out)?;
        }
        out.sync_all()
    })();
    let mut head = [0u8; 16];
    let looks_right = copied.is_ok() && std::fs::File::open(&part).and_then(|mut f| f.read_exact(&mut head)).is_ok() && &head == b"SQLite format 3\0";
    if !looks_right {
        let _ = std::fs::remove_file(&part);
        match copied {
            Err(e) => eprintln!("Couldn't read {}: {e}", src.display()),
            Ok(()) => eprintln!("{} isn't a Zomello backup.", src.display()),
        }
        return false;
    }
    // Keep what's there now, with its write-ahead log (which belongs to it).
    let _ = std::fs::create_dir_all(&backups);
    let kept = backups.join(format!("zomello-before-restore-{}.db", stamp()));
    if db_path.exists() {
        if let Err(e) = std::fs::rename(&db_path, &kept) {
            let _ = std::fs::remove_file(&part);
            eprintln!("Couldn't move the current database aside: {e}");
            return false;
        }
        for side in ["-wal", "-shm"] {
            let from = data_dir.join(format!("zomello.db{side}"));
            if from.exists() {
                let _ = std::fs::rename(&from, backups.join(format!("{}{side}", kept.file_name().unwrap_or_default().to_string_lossy())));
            }
        }
    }
    if let Err(e) = std::fs::rename(&part, &db_path) {
        eprintln!("Couldn't put the backup in place: {e}");
        return false;
    }
    println!("Put back {}.", src.display());
    if kept.exists() {
        println!("The database it replaced is in {}.", kept.display());
    }
    println!("Start Zomello Server again.");
    true
}

#[tokio::main]
async fn main() {
    if std::env::args().nth(1).as_deref() == Some("health") {
        health();
    }
    let data_dir = env("ZOMELLO_DATA").map(PathBuf::from).unwrap_or_else(platform::default_data_dir);
    std::fs::create_dir_all(&data_dir).unwrap_or_else(|e| panic!("can't create the data folder {}: {e}", data_dir.display()));
    let _ = FILE_SETTINGS.set(platform::read_settings(&data_dir));
    let port: u16 = env("ZOMELLO_PORT").and_then(|p| p.parse().ok()).unwrap_or(7311);

    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("install") => std::process::exit(if platform::install(&data_dir, port) { 0 } else { 1 }),
        Some("uninstall") => std::process::exit(if platform::uninstall() { 0 } else { 1 }),
        Some("restore") => std::process::exit(if restore(&data_dir, port, args.get(1)) { 0 } else { 1 }),
        // ZomBeatz Media's push relay for phones (see relay.rs), not a Zomello Server.
        Some("relay") => return relay::run().await,
        _ => {}
    }
    let conn = db::open(&data_dir.join("zomello.db")).expect("can't open the database");
    if command(&conn, &args) {
        return;
    }

    let tls_mode = env("ZOMELLO_TLS").unwrap_or_else(|| "off".into()).to_lowercase();
    let config = Config {
        port,
        bind: env("ZOMELLO_BIND").unwrap_or_else(|| "0.0.0.0".into()),
        tls: tls_mode != "off",
        self_cert: tls_mode == "self",
        public_url: env("ZOMELLO_PUBLIC_URL"),
        data_dir: data_dir.clone(),
    };
    let first_run = db::user_count(&conn).unwrap_or(0) == 0;
    let max_upload = env("ZOMELLO_MAX_UPLOAD_MB").and_then(|v| v.parse::<u64>().ok()).filter(|n| *n > 0).unwrap_or(512) * 1024 * 1024;
    let app: App = Arc::new(AppInner {
        db: Mutex::new(conn),
        config,
        tx: broadcast::channel(256).0,
        fails: Mutex::new(HashMap::new()),
        setup_code: first_run.then(auth::new_setup_code),
        max_upload,
    });

    let tls_config = match tls_mode.as_str() {
        "off" => None,
        "files" => Some(tls::from_files(&env("ZOMELLO_TLS_CERT").expect("ZOMELLO_TLS_CERT"), &env("ZOMELLO_TLS_KEY").expect("ZOMELLO_TLS_KEY"))),
        "self" => Some(tls::self_signed(&data_dir, env("ZOMELLO_HOSTS").as_deref())),
        other => panic!("ZOMELLO_TLS must be off, files or self (got {other})"),
    };

    tokio::spawn(daily_backups(app.clone()));
    let addr = format!("{}:{}", app.config.bind, app.config.port);
    let listener = match tokio::net::TcpListener::bind(&addr).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("Can't use port {} ({e}).", app.config.port);
            if e.kind() == std::io::ErrorKind::AddrInUse {
                eprintln!("Something else is using it: another Zomello Server, or the Zomello app's phone & tablet access.");
                eprintln!("Pick another port with ZOMELLO_PORT in {}", data_dir.join(platform::SETTINGS_FILE).display());
            }
            platform::pause_before_closing();
            std::process::exit(1);
        }
    };
    let users = db::user_count(&app.db.lock().unwrap()).unwrap_or(0);
    println!(
        "Zomello Server {} on {}://{addr}  (data: {})",
        env!("CARGO_PKG_VERSION"),
        if tls_config.is_some() { "https" } else { "http" },
        data_dir.display()
    );
    println!("Settings: {}", data_dir.join(platform::SETTINGS_FILE).display());
    if let Some(code) = app.setup_code.as_deref().filter(|_| users == 0) {
        // Whoever makes the first account is the admin, so it takes this code (only shown here, where the
        // server runs). The browser that opens on this computer gets it in the address.
        let local = format!("{}://localhost:{}", if tls_config.is_some() { "https" } else { "http" }, app.config.port);
        let base = app.config.public_url.clone().unwrap_or_else(|| local.clone());
        println!("First run: create the admin account at {}/#/setup/{code}", base.trim_end_matches('/'));
        println!("           (or open the address and type the setup code {code})");
        platform::maybe_open_browser(&format!("{local}/#/setup/{code}"));
    }
    // Let the Zomello app find this server on the home network (kept alive while the server runs).
    let _announce = discovery::announce(env("ZOMELLO_NAME"), app.config.port, tls_config.is_some(), env("ZOMELLO_DISCOVERY"));
    let router = router(app);
    match tls_config {
        None => axum::serve(listener, router).await.expect("server"),
        Some(cfg) => tls::serve(listener, router, cfg).await,
    }
}
