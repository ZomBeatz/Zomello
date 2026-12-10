//! Keeping the data folder small. Files nothing uses any more are removed after a while, the same file is
//! stored once, daily backups but the newest are packed, and the database gives back the room deleted
//! things left. Admin > Storage shows what takes how much room. (Big photos are made smaller by the app
//! before they're sent, unless an admin turns that off: `keep_photos` in meta.)

use crate::{auth, db, files, now, App, ApiResult};
use axum::{extract::State, http::HeaderMap, response::IntoResponse, Json};
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};

/// Days a file nothing uses is kept: longer than the daily backups go back (14 are kept), so putting back
/// any of them finds its files.
pub const KEEP_UNUSED_DAYS: i64 = 15;

/// Whether the app makes big photos smaller before sending them (yes, unless an admin turned it off).
pub fn shrink_photos(db: &Connection) -> bool {
    db::meta(db, "keep_photos").as_deref() != Some("1")
}

/// Every upload folder something in the database mentions: cards, buckets, boards, chat, forms, profile
/// pictures… Every text column of every table is read, so a new feature's files count without changes here.
pub fn referenced(db: &Connection) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let tables: Vec<String> = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('attachments', 'unused_files')")
        .and_then(|mut st| st.query_map([], |r| r.get(0))?.collect())
        .unwrap_or_default();
    for t in tables {
        let cols: Vec<String> = db.prepare("SELECT name FROM pragma_table_info(?)").and_then(|mut st| st.query_map([&t], |r| r.get(0))?.collect()).unwrap_or_default();
        for c in cols {
            let sql = format!("SELECT \"{c}\" FROM \"{t}\" WHERE typeof(\"{c}\") = 'text' AND instr(\"{c}\", 'attachments/') > 0");
            let Ok(mut st) = db.prepare(&sql) else { continue };
            let Ok(rows) = st.query_map([], |r| r.get::<_, String>(0)) else { continue };
            for text in rows.flatten() {
                out.extend(files::upload_dirs(&text));
            }
        }
    }
    out
}

/// The upload folders in the data folder, as `attachments/<name>/`.
fn folders(app: &App) -> Vec<(String, PathBuf)> {
    std::fs::read_dir(app.config.data_dir.join("attachments"))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            (!name.is_empty() && name.bytes().all(|b| b.is_ascii_hexdigit())).then(|| (format!("attachments/{name}/"), e.path()))
        })
        .collect()
}

/// A file seen for the first time: one kept under several names (see `link_twin`) counts once.
#[cfg(unix)]
fn first_time(m: &std::fs::Metadata, seen: &mut HashSet<(u64, u64)>) -> bool {
    use std::os::unix::fs::MetadataExt;
    m.nlink() < 2 || seen.insert((m.dev(), m.ino()))
}
#[cfg(not(unix))]
fn first_time(_: &std::fs::Metadata, _: &mut HashSet<(u64, u64)>) -> bool {
    true
}

#[cfg(unix)]
fn same_file(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (std::fs::metadata(a), std::fs::metadata(b)) {
        (Ok(x), Ok(y)) => x.dev() == y.dev() && x.ino() == y.ino(),
        _ => false,
    }
}
#[cfg(not(unix))]
fn same_file(_: &Path, _: &Path) -> bool {
    false
}

/// Pictures, videos, or anything else, by the file's name.
fn kind(name: &str) -> usize {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "jpg" | "jpeg" | "png" | "gif" | "webp" | "heic" | "heif" | "avif" | "bmp" | "svg" | "tif" | "tiff" => 0,
        "mp4" | "mov" | "m4v" | "webm" | "mkv" | "avi" | "3gp" | "mpg" | "mpeg" => 1,
        _ => 2,
    }
}

/// The files in an upload folder: (bytes not counted yet, kind) for each.
fn walk(path: &Path, seen: &mut HashSet<(u64, u64)>, out: &mut Vec<(u64, usize)>) {
    for e in std::fs::read_dir(path).into_iter().flatten().flatten() {
        let Ok(m) = e.metadata() else { continue };
        if m.is_dir() {
            walk(&e.path(), seen, out);
        } else {
            let bytes = if first_time(&m, seen) { m.len() } else { 0 };
            out.push((bytes, kind(&e.file_name().to_string_lossy())));
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Sweep {
    /// Only count.
    Look,
    /// Once a day: note files that became unused, forget ones used again, remove those unused for
    /// `KEEP_UNUSED_DAYS`.
    Daily,
    /// An admin's "Remove now": every file nothing uses, except ones sent in the last day (they may be
    /// about to be used, like a file waiting in someone's chat box).
    Now,
}

#[derive(Default)]
pub struct Survey {
    /// Bytes of pictures, videos and other files in use.
    pub used: [u64; 3],
    pub files: usize,
    /// Upload folders nothing uses, and the room removing them would give back.
    pub unused: usize,
    pub unused_bytes: u64,
    pub removed: usize,
    pub freed: u64,
}

/// Bytes in a folder, a file kept under several names counted once.
pub fn bytes_once(path: &Path) -> u64 {
    let mut found = Vec::new();
    walk(path, &mut HashSet::new(), &mut found);
    found.iter().map(|(b, _)| b).sum()
}

/// What the attached files take, and what nothing uses (removed as `how` says).
///
/// It reads the whole database and walks the folders, so it runs on a thread of its own, reading through a
/// connection of its own (db::reader): the server answers everyone else meanwhile.
pub async fn sweep(app: &App, how: Sweep) -> Survey {
    let app = app.clone();
    tokio::task::spawn_blocking(move || sweep_now(&app, how)).await.unwrap_or_default()
}

fn sweep_now(app: &App, how: Sweep) -> Survey {
    let t = now();
    let all = folders(app);
    let reader = db::reader(&app.config.data_dir).ok();
    let refs = match &reader {
        Some(r) => referenced(r),
        None => referenced(&app.db.lock().unwrap()),
    };
    let (used, unused): (Vec<_>, Vec<_>) = all.into_iter().partition(|(d, _)| refs.contains(d));
    let due = {
        let db = app.db.lock().unwrap();
        let mut due: Vec<String> = Vec::new();
        match how {
            Sweep::Look => {}
            Sweep::Daily => {
                let noted: Vec<(String, i64)> = db.prepare("SELECT dir, since FROM unused_files").and_then(|mut st| st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()).unwrap_or_default();
                let unused_now: HashSet<&str> = unused.iter().map(|(d, _)| d.as_str()).collect();
                for (dir, since) in noted {
                    if !unused_now.contains(dir.as_str()) {
                        db.execute("DELETE FROM unused_files WHERE dir = ?", [&dir]).ok();
                    } else if t - since >= KEEP_UNUSED_DAYS * 86_400 {
                        due.push(dir);
                    }
                }
                for (d, _) in &unused {
                    db.execute("INSERT OR IGNORE INTO unused_files (dir, since) VALUES (?, ?)", params![d, t]).ok();
                }
            }
            Sweep::Now => {
                let read = reader.as_ref().unwrap_or(&*db);
                for (d, p) in &unused {
                    let sent: Option<i64> = read.query_row("SELECT MIN(created) FROM attachments WHERE substr(rel, 1, length(?1)) = ?1", [d], |r| r.get(0)).ok().flatten().or_else(|| {
                        let m = std::fs::metadata(p).and_then(|m| m.modified()).ok()?;
                        Some(m.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64)
                    });
                    if sent.is_some_and(|s| t - s >= 86_400) {
                        due.push(d.clone());
                    }
                }
            }
        }
        due
    };

    let mut s = Survey::default();
    let mut seen = HashSet::new();
    for (_, p) in &used {
        let mut found = Vec::new();
        walk(p, &mut seen, &mut found);
        s.files += found.len();
        for (bytes, k) in found {
            s.used[k] += bytes;
        }
    }
    // A file also kept under a name that's in use gives back nothing.
    let mut sizes: HashMap<&str, u64> = HashMap::new();
    for (d, p) in &unused {
        let mut found = Vec::new();
        walk(p, &mut seen, &mut found);
        sizes.insert(d, found.iter().map(|(b, _)| b).sum());
    }
    s.unused = unused.len();
    s.unused_bytes = sizes.values().sum();

    for dir in due {
        let Some(path) = files::attachment_path(app, dir.trim_end_matches('/')) else { continue };
        if std::fs::remove_dir_all(&path).is_ok() || !path.exists() {
            s.removed += 1;
            s.freed += sizes.get(dir.as_str()).copied().unwrap_or(0);
            let db = app.db.lock().unwrap();
            db.execute("DELETE FROM attachments WHERE substr(rel, 1, length(?1)) = ?1", [&dir]).ok();
            db.execute("DELETE FROM unused_files WHERE dir = ?", [&dir]).ok();
        }
    }
    s.unused -= s.removed;
    s.unused_bytes -= s.freed;
    s
}

/// The same file sent again is kept once: its new name becomes another name for the bytes already stored
/// (a hard link), where the disk allows it. Removing either name later leaves the other.
pub fn link_twin(app: &App, rel: &str, hash: &str, len: u64) {
    let Some(new) = files::attachment_path(app, rel) else { return };
    let twins: Vec<String> = {
        let db = app.db.lock().unwrap();
        db.prepare("SELECT rel FROM attachments WHERE hash = ? AND rel != ? LIMIT 8").and_then(|mut st| st.query_map(params![hash, rel], |r| r.get(0))?.collect()).unwrap_or_default()
    };
    for twin in twins {
        let Some(old) = files::attachment_path(app, &twin) else { continue };
        if std::fs::metadata(&old).map(|m| m.len()).ok() != Some(len) {
            continue;
        }
        if same_file(&old, &new) {
            return;
        }
        let mut tmp = new.clone().into_os_string();
        tmp.push(".twin");
        let tmp = PathBuf::from(tmp);
        let _ = std::fs::remove_file(&tmp);
        if std::fs::hard_link(&old, &tmp).is_ok() {
            if std::fs::rename(&tmp, &new).is_ok() {
                return;
            }
            let _ = std::fs::remove_file(&tmp);
        }
    }
}

/// Fingerprint files sent before there were fingerprints (up to `budget` bytes a day), keeping the same
/// file once.
fn fingerprint_older(app: &App, budget: u64) {
    let rows: Vec<String> = {
        let db = app.db.lock().unwrap();
        db.prepare("SELECT rel FROM attachments WHERE hash IS NULL ORDER BY created LIMIT 5000").and_then(|mut st| st.query_map([], |r| r.get(0))?.collect()).unwrap_or_default()
    };
    let mut spent = 0u64;
    for rel in rows {
        if spent > budget {
            break;
        }
        let hashed = files::attachment_path(app, &rel).and_then(|p| {
            let mut f = std::fs::File::open(p).ok()?;
            let mut h = Sha256::new();
            let mut buf = vec![0u8; 256 * 1024];
            let mut len = 0u64;
            loop {
                let n = f.read(&mut buf).ok()?;
                if n == 0 {
                    break;
                }
                h.update(&buf[..n]);
                len += n as u64;
            }
            Some((format!("{:x}", h.finalize()), len))
        });
        // A file that's gone gets an empty fingerprint, so it isn't tried again.
        let (hash, len) = hashed.unwrap_or_default();
        spent += len;
        app.db.lock().unwrap().execute("UPDATE attachments SET hash = ? WHERE rel = ?", params![hash, rel]).ok();
        if !hash.is_empty() {
            link_twin(app, &rel, &hash, len);
        }
    }
}

/// Daily backups but the newest are packed (a database copy packs to a fraction of its size). The newest
/// stays as it is, ready to put back.
pub fn pack_backups(app: &App) {
    let dir = app.config.data_dir.join("backups");
    let mut daily: Vec<String> = std::fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|n| n.starts_with("zomello-2") && n.ends_with(".db"))
        .collect();
    daily.sort();
    daily.pop();
    for name in daily {
        let src = dir.join(&name);
        let part = dir.join(format!("{name}.gz.part"));
        let packed = (|| -> std::io::Result<()> {
            let mut input = std::fs::File::open(&src)?;
            let mut gz = flate2::write::GzEncoder::new(std::fs::File::create(&part)?, flate2::Compression::default());
            std::io::copy(&mut input, &mut gz)?;
            gz.finish()?.sync_all()?;
            std::fs::rename(&part, dir.join(format!("{name}.gz")))?;
            std::fs::remove_file(&src)
        })();
        if let Err(e) = packed {
            let _ = std::fs::remove_file(&part);
            eprintln!("couldn't pack the backup {name}: {e}");
        }
    }
}

/// Give back the room deleted things left in the database file, and empty its write-ahead log.
///
/// A few megabytes at a time, letting go of the database in between, so nobody waits long. A database made
/// before 0.7.1 gives it back in one go the first time a fifth of it (and at least 1 MB) is empty, which also
/// switches it to the step-by-step way (`auto_vacuum = INCREMENTAL`, set for new ones in db::open).
pub fn compact(app: &App) {
    const PAGES_A_STEP: i64 = 1024;
    let checkpoint = |db: &Connection| db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(())).ok();
    let n = |db: &Connection, p: &str| db.query_row(&format!("PRAGMA {p}"), [], |r| r.get::<_, i64>(0)).unwrap_or(0);
    {
        let db = app.db.lock().unwrap();
        checkpoint(&db);
        if n(&db, "auto_vacuum") != 2 {
            let (free, pages) = (n(&db, "freelist_count"), n(&db, "page_count"));
            if free * 5 >= pages && free * n(&db, "page_size") >= 1 << 20 {
                db.execute_batch("PRAGMA auto_vacuum = INCREMENTAL; VACUUM;").ok();
                checkpoint(&db);
            }
            return;
        }
    }
    for _ in 0..100_000 {
        let left = {
            let db = app.db.lock().unwrap();
            // It frees a page each time it's stepped: step it to the end.
            if let Ok(mut st) = db.prepare(&format!("PRAGMA incremental_vacuum({PAGES_A_STEP})")) {
                if let Ok(mut rows) = st.query([]) {
                    while let Ok(Some(_)) = rows.next() {}
                }
            }
            n(&db, "freelist_count")
        };
        if left == 0 {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    checkpoint(&app.db.lock().unwrap());
}

/// Free room on the disk the data folder is on.
#[cfg(unix)]
#[allow(clippy::useless_conversion)]
pub fn free_space(path: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let c = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    // SAFETY: statvfs fills in the struct it's given, and `c` is a valid C string for the call.
    let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
    (unsafe { libc::statvfs(c.as_ptr(), &mut s) } == 0).then(|| u64::from(s.f_bavail) * u64::from(s.f_frsize))
}
#[cfg(not(unix))]
pub fn free_space(_: &Path) -> Option<u64> {
    None
}

/// Once a day, after the backup: files nothing uses, fingerprints, packed backups, a compact database.
pub async fn daily(app: &App) {
    sweep(app, Sweep::Daily).await;
    let app = app.clone();
    let _ = tokio::task::spawn_blocking(move || {
        fingerprint_older(&app, 2 << 30);
        pack_backups(&app);
        compact(&app);
    })
    .await;
}

/// GET /api/admin/storage: what takes how much room, files nothing uses, free disk space, and the photo setting.
pub async fn info(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let s = sweep(&app, Sweep::Look).await;
    let dir = &app.config.data_dir;
    let size = |n: &str| std::fs::metadata(dir.join(n)).map(|m| m.len()).unwrap_or(0);
    let backups = crate::admin::list_backups(&app);
    Ok(Json(json!({
        "pictures": s.used[0],
        "videos": s.used[1],
        "other": s.used[2],
        "files": s.files,
        "unused": s.unused,
        "unusedBytes": s.unused_bytes,
        "keepDays": KEEP_UNUSED_DAYS,
        "database": size("zomello.db") + size("zomello.db-wal"),
        "backups": backups.iter().filter_map(|b| b["bytes"].as_u64()).sum::<u64>(),
        "backupCount": backups.len(),
        "free": free_space(dir),
        "shrinkPhotos": shrink_photos(&app.db.lock().unwrap()),
    }))
    .into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Prefs {
    shrink_photos: bool,
}

/// POST /api/admin/storage: make big photos smaller when they're attached (the default), or keep them as they are.
pub async fn set(State(app): State<App>, headers: HeaderMap, Json(req): Json<Prefs>) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    db::set_meta(&app.db.lock().unwrap(), "keep_photos", if req.shrink_photos { "0" } else { "1" });
    Ok("ok".into_response())
}

/// POST /api/admin/storage/clean: remove every file nothing uses now (except ones sent in the last day).
pub async fn clean(State(app): State<App>, headers: HeaderMap) -> ApiResult {
    auth::require_admin(&app, &headers)?;
    let s = sweep(&app, Sweep::Now).await;
    Ok(Json(json!({ "removed": s.removed, "freed": s.freed, "unused": s.unused, "unusedBytes": s.unused_bytes })).into_response())
}
