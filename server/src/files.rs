//! Attached files, calendar feeds, and the web app itself.

use crate::{auth, err, now, random_hex, App, ApiError, ApiResult};
use axum::{
    body::{Body, Bytes},
    extract::{Path as UrlPath, State},
    http::{header, HeaderMap, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use futures_util::StreamExt;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    path::{Component, Path, PathBuf},
};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

const ATTACH_DIR: &str = "attachments";

fn safe_name(name: &str) -> String {
    let s: String = name.chars().map(|c| if c.is_alphanumeric() || "-_. ".contains(c) { c } else { '_' }).collect();
    let s = s.trim().trim_start_matches('.').to_string();
    if s.is_empty() { "file".into() } else { s.chars().take(120).collect() }
}

pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `attachments/<id>/<name>` inside the data folder, refusing anything that tries to escape it.
pub fn attachment_path(app: &App, rel: &str) -> Option<PathBuf> {
    let p = Path::new(rel);
    if !p.starts_with(ATTACH_DIR) || p.components().any(|c| !matches!(c, Component::Normal(_))) {
        return None;
    }
    Some(app.config.data_dir.join(p))
}

/// The upload a stored file belongs to, `attachments/<time+random>/`. Each upload gets its own folder, so
/// this names it however the file's own name is written.
pub fn upload_dir(rel: &str) -> Option<String> {
    let (dir, _) = rel.strip_prefix("attachments/")?.split_once('/')?;
    (!dir.is_empty() && dir.bytes().all(|b| b.is_ascii_hexdigit())).then(|| format!("attachments/{dir}/"))
}

/// Every upload mentioned in a card's, bucket's or board's JSON.
pub fn upload_dirs(json: &str) -> BTreeSet<String> {
    json.match_indices("attachments/")
        .filter_map(|(i, _)| {
            let rest = &json[i + "attachments/".len()..];
            let n = rest.bytes().take_while(u8::is_ascii_hexdigit).count();
            (n > 0 && rest[n..].starts_with('/')).then(|| format!("attachments/{}/", &rest[..n]))
        })
        .collect()
}

/// Is there a stored file for this upload? (A path from another server or an old backup has nothing to protect.)
pub fn upload_exists(app: &App, dir: &str) -> bool {
    app.config.data_dir.join(dir.trim_end_matches('/')).is_dir()
}

/// May `user` open the file(s) of this upload (`dir` from [`upload_dir`], or a whole path)? Yes if they
/// sent it, or it's on a card in a bucket they can see, in a board's settings, or in a chat they can read.
pub fn may_read(db: &Connection, user: &str, dir: &str) -> bool {
    let mine = db
        .query_row("SELECT 1 FROM attachments WHERE uploader = ?1 AND substr(rel, 1, length(?2)) = ?2", params![user, dir], |_| Ok(()))
        .optional()
        .ok()
        .flatten()
        .is_some();
    // Someone's profile picture: everyone on the server sees it.
    let face = || db.query_row("SELECT 1 FROM users WHERE substr(avatar, 1, length(?1)) = ?1 AND disabled = 0", [dir], |_| Ok(())).is_ok();
    mine || face() || crate::sync::boards_of(db, user).iter().any(|board| {
        let Some(a) = crate::access::of(db, board, user) else { return false };
        let has = |sql: &str| db.query_row(sql, params![board, dir], |_| Ok(())).is_ok();
        let mut st = db.prepare("SELECT data FROM cards WHERE board_id = ? AND instr(data, ?) > 0").unwrap();
        let on_card = st
            .query_map(params![board, dir], |r| r.get::<_, String>(0))
            .unwrap()
            .flatten()
            .any(|d| serde_json::from_str::<Value>(&d).is_ok_and(|c| a.sees(c["listId"].as_str())));
        on_card
            || has("SELECT 1 FROM boards WHERE id = ? AND instr(data, ?) > 0")
            || has("SELECT 1 FROM forms WHERE board_id = ? AND instr(data, ?) > 0")
            || crate::chat::may_read(db, board, user) && has("SELECT 1 FROM messages WHERE board_id = ? AND instr(files, ?) > 0 LIMIT 1")
    })
}

/// POST /api/attachment: store an uploaded file (raw body, name in `x-name`). Returns its path.
/// Written to disk as it arrives, so a big file doesn't have to fit in the server's memory.
pub async fn upload(State(app): State<App>, headers: HeaderMap, body: Body) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let too_big = || err(StatusCode::PAYLOAD_TOO_LARGE, &format!("That file is too big for this server ({} MB at most).", app.max_upload / (1024 * 1024)));
    if headers.get(header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()?.parse::<u64>().ok()).is_some_and(|n| n > app.max_upload) {
        return Err(too_big());
    }
    let name = headers.get("x-name").and_then(|v| v.to_str().ok()).map(percent_decode).unwrap_or_else(|| "file".into());
    let rel = format!("{ATTACH_DIR}/{}{}/{}", now(), random_hex(4), safe_name(&name));
    let abs = app.config.data_dir.join(&rel);
    let dir = abs.parent().unwrap().to_path_buf();
    tokio::fs::create_dir_all(&dir).await.map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()))?;
    let written: Result<(String, u64), ApiError> = async {
        let disk = |e: std::io::Error| err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string());
        let mut f = tokio::fs::File::create(&abs).await.map_err(disk)?;
        let mut stream = body.into_data_stream();
        let mut total = 0u64;
        let mut hash = Sha256::new();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| err(StatusCode::BAD_REQUEST, "The upload stopped before the whole file arrived. Try again."))?;
            total += chunk.len() as u64;
            if total > app.max_upload {
                return Err(too_big());
            }
            hash.update(&chunk);
            f.write_all(&chunk).await.map_err(disk)?;
        }
        f.flush().await.map_err(disk)?;
        Ok((format!("{:x}", hash.finalize()), total))
    }
    .await;
    let (hash, len) = match written {
        Ok(w) => w,
        Err(e) => {
            // Don't leave half a file behind (on a full disk it would only take more room).
            let _ = tokio::fs::remove_dir_all(&dir).await;
            return Err(e);
        }
    };
    crate::storage::link_twin(&app, &rel, &hash, len);
    app.db.lock().unwrap().execute("INSERT OR REPLACE INTO attachments (rel, uploader, created, hash) VALUES (?, ?, ?, ?)", params![rel, user.id, now(), hash]).ok();
    Ok(rel.into_response())
}

/// Keep bytes as a new upload (a form's attached files). `uploader` is a person's id, or "form:<board>".
pub async fn store_bytes(app: &App, name: &str, bytes: &[u8], uploader: &str) -> Result<String, String> {
    let rel = format!("{ATTACH_DIR}/{}{}/{}", now(), random_hex(4), safe_name(name));
    let abs = app.config.data_dir.join(&rel);
    let dir = abs.parent().unwrap().to_path_buf();
    let written = async {
        tokio::fs::create_dir_all(&dir).await?;
        tokio::fs::write(&abs, bytes).await
    }
    .await;
    if let Err(e) = written {
        let _ = tokio::fs::remove_dir_all(&dir).await;
        return Err(e.to_string());
    }
    let hash = format!("{:x}", Sha256::digest(bytes));
    crate::storage::link_twin(app, &rel, &hash, bytes.len() as u64);
    app.db.lock().unwrap().execute("INSERT OR REPLACE INTO attachments (rel, uploader, created, hash) VALUES (?, ?, ?, ?)", params![rel, uploader, now(), hash]).ok();
    Ok(rel)
}

/// Take back an upload that never got used.
pub async fn remove_upload(app: &App, rel: &str) {
    if let Some(dir) = upload_dir(rel) {
        let _ = tokio::fs::remove_dir_all(app.config.data_dir.join(dir.trim_end_matches('/'))).await;
        app.db.lock().unwrap().execute("DELETE FROM attachments WHERE rel = ?", [rel]).ok();
    }
}

/// GET /api/file/{*rel}: a stored file, for people who uploaded it or can see a board that uses it.
pub async fn file(State(app): State<App>, headers: HeaderMap, UrlPath(rel): UrlPath<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let path = attachment_path(&app, &rel).ok_or_else(|| err(StatusCode::FORBIDDEN, "Not allowed"))?;
    let key = upload_dir(&rel).unwrap_or_else(|| rel.clone());
    if !may_read(&app.db.lock().unwrap(), &user.id, &key) {
        return Err(err(StatusCode::FORBIDDEN, "Not allowed"));
    }
    let mut f = tokio::fs::File::open(&path).await.map_err(|_| err(StatusCode::NOT_FOUND, "Not found"))?;
    let len = f.metadata().await.map_err(|_| err(StatusCode::NOT_FOUND, "Not found"))?.len();
    // Part of it, for a player skipping ahead in a video (Safari won't play one without this).
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok()).and_then(|r| byte_range(r, len));
    let (start, end) = range.unwrap_or((0, len.saturating_sub(1)));
    let count = if len == 0 { 0 } else { end - start + 1 };
    if start > 0 {
        f.seek(std::io::SeekFrom::Start(start)).await.map_err(|_| err(StatusCode::NOT_FOUND, "Not found"))?;
    }
    let f = f.take(count);
    let mime = mime_guess::from_path(&path).first_or_octet_stream().to_string();
    // An uploaded web page or drawing can't run anything here. (Browsers' PDF viewers don't open in a sandbox.)
    let csp = if mime == "application/pdf" { "script-src 'none'" } else { "sandbox" };
    // Sent in pieces, so a big video doesn't have to fit in the server's memory.
    let chunks = futures_util::stream::unfold(Some(f), |f| async move {
        let mut f = f?;
        let mut buf = vec![0u8; 256 * 1024];
        match f.read(&mut buf).await {
            Ok(0) => None,
            Ok(n) => {
                buf.truncate(n);
                Some((Ok::<_, std::io::Error>(Bytes::from(buf)), Some(f)))
            }
            Err(e) => Some((Err(e), None)),
        }
    });
    let mut res = (
        [
            (header::CONTENT_TYPE, mime),
            (header::CONTENT_LENGTH, count.to_string()),
            (header::ACCEPT_RANGES, "bytes".into()),
            (header::CACHE_CONTROL, "private, max-age=86400".into()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
            (header::CONTENT_SECURITY_POLICY, csp.into()),
        ],
        Body::from_stream(chunks),
    )
        .into_response();
    if range.is_some() {
        *res.status_mut() = StatusCode::PARTIAL_CONTENT;
        res.headers_mut().insert(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}").parse().unwrap());
    }
    Ok(res)
}

/// The one range in a `Range: bytes=…` header, as its first and last byte. None: send the whole file.
pub fn byte_range(header: &str, len: u64) -> Option<(u64, u64)> {
    let spec = header.trim().strip_prefix("bytes=")?.trim();
    if spec.contains(',') || len == 0 {
        return None;
    }
    let (a, b) = spec.split_once('-')?;
    let (start, end) = if a.is_empty() {
        // The last n bytes.
        let n: u64 = b.trim().parse().ok()?;
        (len.saturating_sub(n), len - 1)
    } else {
        let start: u64 = a.trim().parse().ok()?;
        let end = if b.trim().is_empty() { len - 1 } else { b.trim().parse::<u64>().ok()?.min(len - 1) };
        (start, end)
    };
    (start <= end && start < len).then_some((start, end))
}

/// GET /api/calendar/{board}/{feed}: a board's calendar feed, fetched by the server. Only addresses
/// saved on a board you can see are fetched, so this can't be used to make the server fetch anything else.
pub async fn calendar(State(app): State<App>, headers: HeaderMap, UrlPath((board, feed)): UrlPath<(String, String)>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let url = {
        let db = app.db.lock().unwrap();
        if !crate::db::is_member(&db, &board, &user.id).unwrap_or(false) {
            return Err(err(StatusCode::FORBIDDEN, "That board isn't shared with you."));
        }
        db.query_row("SELECT data FROM boards WHERE id = ?", [&board], |r| r.get::<_, String>(0))
            .ok()
            .and_then(|d| serde_json::from_str::<Value>(&d).ok())
            .and_then(|d| d["calendarFeeds"].as_array()?.iter().find(|f| f["id"] == feed.as_str())?.get("url")?.as_str().map(str::to_string))
    };
    let url = url.ok_or_else(|| err(StatusCode::NOT_FOUND, "No such calendar on that board"))?;
    match crate::calendar::fetch_text(&url).await {
        Ok(ics) => Ok(([(header::CONTENT_TYPE, "text/calendar; charset=utf-8")], ics).into_response()),
        Err(e) => Err(err(StatusCode::BAD_GATEWAY, &e)),
    }
}

/// GET /api/import/trello/{id}: a public Trello board's JSON (Import > From a link), fetched from trello.com only.
pub async fn trello(State(app): State<App>, headers: HeaderMap, UrlPath(id): UrlPath<String>) -> ApiResult {
    auth::require(&app, &headers)?;
    if !crate::calendar::trello_id_ok(&id) {
        return Err(err(StatusCode::BAD_REQUEST, "That isn't a Trello board link"));
    }
    match crate::calendar::fetch_trello(&id).await {
        Ok(json) => Ok(([(header::CONTENT_TYPE, "application/json")], json).into_response()),
        Err(e) => Err(err(StatusCode::BAD_GATEWAY, &e)),
    }
}

/// The web app, built in. index.html is marked so the page knows it's talking to a Zomello Server.
#[derive(rust_embed::Embed)]
#[folder = "../dist"]
struct Web;

/// What the app's pages may load and run: only their own scripts, never inside another site's frame.
/// Notes from other people can't bring in scripts even if one slipped through the cleaner.
const WEB_CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https:; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/// Which build of the app this server has: its page names every file by its contents, so it changes with any update.
/// It's in the page and in the live connection's first message, so an open page knows when it's out of date.
pub fn web_build() -> &'static str {
    static BUILD: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    BUILD.get_or_init(|| {
        let mut h = Sha256::new();
        h.update(env!("CARGO_PKG_VERSION"));
        h.update(Web::get("index.html").map(|f| f.data.into_owned()).unwrap_or_default());
        h.finalize().iter().take(8).map(|b| format!("{b:02x}")).collect()
    })
}

pub async fn web(uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    // Marks the page as running on a server (a file, so the page needs no inline script).
    if path == "zomello-flag.js" {
        return ([(header::CONTENT_TYPE, "text/javascript"), (header::CACHE_CONTROL, "no-cache")], "window.__ZOMELLO_SERVER__=1;").into_response();
    }
    if !path.is_empty() && !path.starts_with("api/") {
        if let Some(f) = Web::get(path) {
            let mime = mime_guess::from_path(path).first_or_octet_stream().to_string();
            let mime = if path.ends_with(".webmanifest") { "application/manifest+json".to_string() } else { mime };
            // Built files have hashed names and never change; the rest should be checked for updates.
            let cache = if path.starts_with("assets/") { "public, max-age=31536000, immutable" } else { "no-cache" };
            return ([(header::CONTENT_TYPE, mime), (header::CACHE_CONTROL, cache.to_string())], f.data.into_owned()).into_response();
        }
    }
    if path.starts_with("api/") {
        return err(StatusCode::NOT_FOUND, "No such API").into_response();
    }
    match Web::get("index.html") {
        Some(f) => {
            let html = String::from_utf8_lossy(&f.data).replacen(
                "<head>",
                &format!("<head><script src=\"/zomello-flag.js\"></script><meta name=\"zomello-build\" content=\"{}\">", web_build()),
                1,
            );
            (
                [
                    (header::CONTENT_TYPE, "text/html; charset=utf-8"),
                    (header::CACHE_CONTROL, "no-cache"),
                    (header::CONTENT_SECURITY_POLICY, WEB_CSP),
                    (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
                    (header::REFERRER_POLICY, "no-referrer"),
                    // Public board links (/p/…) aren't for search engines.
                    (header::HeaderName::from_static("x-robots-tag"), if path.starts_with("p/") { "noindex" } else { "all" }),
                ],
                html,
            )
                .into_response()
        }
        None => (StatusCode::NOT_FOUND, "The web app wasn't built into this server. Run `npm run build` before building the server.").into_response(),
    }
}
