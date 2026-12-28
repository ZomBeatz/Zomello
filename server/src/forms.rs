//! Request forms: a public page where people without an account ask for something, and each request
//! becomes a card. The board's owner picks the questions (and which of the board's fields they fill in),
//! what every new card gets (labels, priority, people, a due date), the color, a logo and the words,
//! and whether people can attach files.
//!
//! Everything a stranger types is kept as plain text: it never becomes formatting, links or HTML.

use crate::{auth, db, err, files, now, random_hex, social, App, ApiError, ApiResult};
use axum::{
    body::Bytes,
    extract::{FromRequest, Multipart, Path, Request, State},
    http::{header, HeaderMap, StatusCode},
    response::{Html, IntoResponse, Response},
    Json,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};

const TYPES: [&str; 7] = ["short", "long", "choice", "checks", "date", "email", "number"];
/// Files someone may attach to one request, and how big each may be (less if the server takes less).
pub const MAX_FILES: usize = 3;
pub const FILE_MB: u64 = 10;
/// The most a request may be, files and all.
pub const BODY_LIMIT: usize = (MAX_FILES as u64 * FILE_MB * 1024 * 1024 + 1024 * 1024) as usize;
/// The biggest picture another app may send with a request, and the most its JSON may be (a picture grows by a third as text).
const PICTURE_MB: u64 = 2;
pub const JSON_LIMIT: usize = 3 * 1024 * 1024;
/// The most JSON without a picture.
const JSON_WORDS: usize = 60_000;
/// Requests a form takes in an hour, and how much its files may add up to.
const HOURLY_REQUESTS: i64 = 30;
const HOURLY_BYTES: u64 = 100 * 1024 * 1024;
/// Words on the page that the owner can change (they arrive in the owner's language).
const WORDS: [&str; 14] = ["name", "what", "details", "send", "thanks", "another", "optional", "files", "filesNote", "missing", "tooBig", "busy", "filesAgain", "from"];

/// How big each attached file may be, in bytes.
fn file_cap(app: &App) -> u64 {
    (FILE_MB * 1024 * 1024).min(app.max_upload)
}

/// A board's form, with the address of its page and the limits for attached files.
pub fn form_of(app: &App, db: &Connection, board: &str) -> Option<Value> {
    let (token, data): (String, String) = db.query_row("SELECT token, data FROM forms WHERE board_id = ?", [board], |r| Ok((r.get(0)?, r.get(1)?))).optional().ok().flatten()?;
    let mut v: Value = serde_json::from_str(&data).ok()?;
    v["path"] = json!(format!("/form/{token}"));
    v["maxFiles"] = json!(MAX_FILES);
    v["fileMb"] = json!((file_cap(app) / (1024 * 1024)).max(1));
    Some(v)
}

fn require_owner(db: &Connection, board: &str, user: &db::User) -> Result<(), ApiError> {
    let owner = db::board_owner(db, board).ok().flatten().ok_or_else(|| err(StatusCode::NOT_FOUND, "No such board"))?;
    if owner != user.id && !user.is_admin {
        return Err(err(StatusCode::FORBIDDEN, "Only the board's owner can change that."));
    }
    Ok(())
}

/// GET /api/boards/{id}/form
pub async fn get_form(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    require_owner(&db, &board, &user)?;
    Ok(Json(form_of(&app, &db, &board)).into_response())
}

fn text(v: &Value, n: usize) -> String {
    v.as_str().unwrap_or("").trim().chars().take(n).collect()
}

fn board_data(db: &Connection, board: &str) -> Value {
    db.query_row("SELECT data FROM boards WHERE id = ?", [board], |r| r.get::<_, String>(0)).ok().and_then(|d| serde_json::from_str(&d).ok()).unwrap_or(Value::Null)
}

/// May a question of this type fill in a field of that type?
fn fits(question: &str, field: &str) -> bool {
    matches!(
        (question, field),
        ("short" | "long" | "email" | "checks" | "choice", "text") | ("short" | "email", "url") | ("number", "number") | ("date", "date") | ("choice", "select") | ("checks", "checkbox")
    )
}

/// The form as it's kept: only known settings, each checked and cut to size.
fn clean(app: &App, db: &Connection, board: &str, user: &db::User, req: &Value) -> Result<Value, ApiError> {
    let list = req["listId"].as_str().unwrap_or("");
    if db.query_row("SELECT 1 FROM lists WHERE id = ? AND board_id = ?", params![list, board], |_| Ok(())).is_err() {
        return Err(err(StatusCode::BAD_REQUEST, "Pick the bucket for new requests."));
    }
    let b = board_data(db, board);
    let fields: Vec<&Value> = b["fields"].as_array().into_iter().flatten().collect();
    let mut words = Map::new();
    for k in WORDS {
        words.insert(k.into(), json!(text(&req["labels"][k], 300)));
    }
    let mut seen = std::collections::BTreeSet::new();
    let mut questions = vec![];
    for q in req["questions"].as_array().into_iter().flatten().take(20) {
        let kind = q["type"].as_str().filter(|t| TYPES.contains(t)).unwrap_or("short");
        let label = text(&q["label"], 200);
        let mut id: String = text(&q["id"], 24).chars().filter(char::is_ascii_alphanumeric).collect();
        if id.is_empty() || !seen.insert(id.clone()) {
            id = random_hex(4);
            seen.insert(id.clone());
        }
        let mut options: Vec<String> = vec![];
        if matches!(kind, "choice" | "checks") {
            for o in q["options"].as_array().into_iter().flatten() {
                let o = text(o, 100);
                if !o.is_empty() && !options.contains(&o) && options.len() < 30 {
                    options.push(o);
                }
            }
        }
        let field = q["field"].as_str().filter(|f| fields.iter().any(|d| d["id"] == *f && fits(kind, d["type"].as_str().unwrap_or(""))));
        if label.is_empty() || (matches!(kind, "choice" | "checks") && options.is_empty()) {
            continue;
        }
        questions.push(json!({ "id": id, "label": label, "type": kind, "required": q["required"] == true, "options": options, "field": field }));
    }
    let labels: Vec<&Value> = b["labels"].as_array().into_iter().flatten().filter_map(|l| l.get("id")).collect();
    let members: Vec<String> = db::members(db, board).unwrap_or_default().into_iter().map(|m| m.display_name).collect();
    let d = &req["defaults"];
    let defaults = json!({
        "labelIds": d["labelIds"].as_array().into_iter().flatten().filter(|l| labels.contains(l)).take(20).collect::<Vec<_>>(),
        "priority": Some(text(&d["priority"], 40)).filter(|p| !p.is_empty()),
        "assignees": d["assignees"].as_array().into_iter().flatten().filter_map(|a| a.as_str()).filter(|a| members.iter().any(|m| m == a)).take(10).collect::<Vec<_>>(),
        "dueDays": d["dueDays"].as_i64().filter(|n| (0..=365).contains(n)),
    });
    let color = text(&req["look"]["color"], 7);
    let color = (color.len() == 7 && color.starts_with('#') && color[1..].chars().all(|c| c.is_ascii_hexdigit())).then_some(color);
    // A picture the owner uploaded (so they can open it), of a kind every browser shows.
    let logo = req["look"]["logo"].as_str().filter(|rel| {
        files::upload_dir(rel).is_some_and(|dir| files::upload_exists(app, &dir) && files::may_read(db, &user.id, &dir)) && is_picture(rel)
    });
    Ok(json!({
        "listId": list,
        "title": text(&req["title"], 120),
        "intro": text(&req["intro"], 2000),
        "lang": text(&req["lang"], 10),
        "labels": words,
        "name": req["name"].as_str().filter(|s| ["optional", "off"].contains(s)).unwrap_or("required"),
        "details": req["details"] != false,
        "questions": questions,
        "defaults": defaults,
        "look": { "color": color, "logo": logo },
        "files": req["files"] == true,
    }))
}

fn is_picture(rel: &str) -> bool {
    picture_type(rel).is_some()
}

fn picture_type(rel: &str) -> Option<&'static str> {
    match rel.rsplit('.').next()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

/// POST /api/boards/{id}/form: turn it on, or change it. `newLink` makes the old link stop working.
pub async fn set_form(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>, Json(req): Json<Value>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    require_owner(&db, &board, &user)?;
    let data = clean(&app, &db, &board, &user, &req)?;
    db.execute("INSERT INTO forms (board_id, token, data) VALUES (?1, ?2, ?3) ON CONFLICT(board_id) DO UPDATE SET data = ?3", params![board, random_hex(12), data.to_string()]).ok();
    if req["newLink"] == true {
        db.execute("UPDATE forms SET token = ? WHERE board_id = ?", params![random_hex(12), board]).ok();
    }
    Ok(Json(form_of(&app, &db, &board)).into_response())
}

/// DELETE /api/boards/{id}/form
pub async fn remove_form(State(app): State<App>, headers: HeaderMap, Path(board): Path<String>) -> ApiResult {
    let user = auth::require(&app, &headers)?;
    let db = app.db.lock().unwrap();
    require_owner(&db, &board, &user)?;
    db.execute("DELETE FROM forms WHERE board_id = ?", [&board]).ok();
    Ok("ok".into_response())
}

// ---- The public page ----

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&#39;")
}

fn find_form(db: &Connection, token: &str) -> Option<(String, Value)> {
    let (board, data): (String, String) = db.query_row("SELECT board_id, data FROM forms WHERE token = ?", [token], |r| Ok((r.get(0)?, r.get(1)?))).optional().ok().flatten()?;
    Some((board, serde_json::from_str(&data).ok()?))
}

fn word<'a>(f: &'a Value, k: &str, fallback: &'a str) -> &'a str {
    f["labels"][k].as_str().filter(|s| !s.is_empty()).unwrap_or(fallback)
}

/// Text on the accent color: dark on light colors (yellow, mint…), white on the rest.
fn ink(hex: &str) -> &'static str {
    let c = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).map(|v| f64::from(v) / 255.0).unwrap_or(0.0);
    let lin = |v: f64| if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) };
    let l = 0.2126 * lin(c(1)) + 0.7152 * lin(c(3)) + 0.0722 * lin(c(5));
    // Whichever contrasts more with the color.
    if (l + 0.05) / 0.05 > 1.05 / (l + 0.05) { "#111" } else { "#fff" }
}

fn page(f: &Value, top: &str, body: &str, status: StatusCode) -> Response {
    const CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
    let color = f["look"]["color"].as_str().filter(|c| c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|x| x.is_ascii_hexdigit())).unwrap_or("#1f6fa9");
    let html = format!(
        "<!doctype html><html lang=\"{lang}\"><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\"><meta name=robots content=noindex><title>{title}</title><style>\
         :root{{color-scheme:light dark;--a:{color};font:16px/1.5 system-ui,sans-serif}}body{{max-width:36rem;margin:2rem auto;padding:0 1rem}}\
         header{{display:flex;align-items:center;gap:.8rem;border-bottom:4px solid var(--a);padding-bottom:.8rem;margin-bottom:1rem}}header h1{{margin:0;font-size:1.6rem}}\
         .logo{{max-height:56px;max-width:160px;border-radius:8px}}.icon{{font-size:2.2rem}}\
         label,legend{{display:block;margin:1.1rem 0 .3rem;font-weight:600}}fieldset{{border:0;padding:0;margin:0}}fieldset label{{font-weight:400;margin:.25rem 0}}\
         input:not([type=radio]):not([type=checkbox]),textarea{{width:100%;box-sizing:border-box;font:inherit;padding:.6rem;border:1px solid #8888;border-radius:8px}}\
         input:focus,textarea:focus{{outline:2px solid var(--a);outline-offset:1px}}input[type=radio],input[type=checkbox]{{accent-color:var(--a);margin-right:.4rem}}\
         textarea{{min-height:8rem}}small{{opacity:.75;font-weight:400}}.req{{color:var(--a)}}\
         button{{margin-top:1.4rem;font:inherit;font-weight:600;padding:.6rem 1.4rem;border:0;border-radius:8px;background:var(--a);color:{ink};cursor:pointer}}\
         .hp{{position:absolute;left:-9999px}}p{{white-space:pre-wrap}}a{{color:var(--a)}}.err{{color:#d33;font-weight:600}}\
         </style><header>{top}<h1>{title}</h1></header>{body}</html>",
        lang = esc(f["lang"].as_str().unwrap_or("en")),
        ink = ink(color),
        title = esc(f["title"].as_str().unwrap_or("")),
    );
    (
        status,
        [(header::CONTENT_SECURITY_POLICY, CSP), (header::X_CONTENT_TYPE_OPTIONS, "nosniff"), (header::REFERRER_POLICY, "same-origin"), (header::CACHE_CONTROL, "no-store")],
        Html(html),
    )
        .into_response()
}

/// The logo, or the board's own icon (an emoji), at the top of the page.
fn top(db: &Connection, board: &str, f: &Value, token: &str) -> String {
    if f["look"]["logo"].is_string() {
        return format!("<img class=logo src=\"/form/{}/logo\" alt=\"\">", esc(token));
    }
    board_data(db, board)["icon"].as_str().filter(|i| !i.is_empty() && i.chars().count() <= 8).map(|i| format!("<span class=icon aria-hidden=true>{}</span>", esc(i))).unwrap_or_default()
}

/// The form. `prev`: what was sent, filled in again (files can't be: the browser won't allow it).
fn form_html(f: &Value, error: &str, prev: Option<&Sent>) -> String {
    let val = |k: &str| esc(&prev.map(|p| p.get(k, 5000)).unwrap_or_default());
    let opt = esc(word(f, "optional", "optional"));
    let mark = |required: bool| if required { " <span class=req aria-hidden=true>*</span>".to_string() } else { format!(" <small>({opt})</small>") };
    let mut h = format!("<p>{}</p>", esc(f["intro"].as_str().unwrap_or("")));
    if !error.is_empty() {
        h += &format!("<p class=err role=alert>{}</p>", esc(error));
    }
    let files = f["files"] == true;
    h += if files { "<form method=post enctype=multipart/form-data>" } else { "<form method=post>" };
    let name = f["name"].as_str().unwrap_or("required");
    if name != "off" {
        h += &format!(
            "<label for=n>{}{}</label><input id=n name=name maxlength=80 autocomplete=name value=\"{}\"{}>",
            esc(word(f, "name", "Your name")),
            mark(name == "required"),
            val("name"),
            if name == "required" { " required" } else { "" }
        );
    }
    h += &format!("<label for=w>{}{}</label><input id=w name=what maxlength=200 required value=\"{}\">", esc(word(f, "what", "What do you need?")), mark(true), val("what"));
    if f["details"] != false {
        h += &format!("<label for=d>{}</label><textarea id=d name=details maxlength=4000>{}</textarea>", esc(word(f, "details", "Details (optional)")), val("details"));
    }
    for q in f["questions"].as_array().into_iter().flatten() {
        let id = esc(q["id"].as_str().unwrap_or(""));
        let label = esc(q["label"].as_str().unwrap_or(""));
        let required = q["required"] == true;
        let req = if required { " required" } else { "" };
        let options = q["options"].as_array().cloned().unwrap_or_default();
        let key = format!("q_{}", q["id"].as_str().unwrap_or(""));
        let v = val(&key);
        let picked = prev.map(|p| p.all(&key)).unwrap_or_default();
        h += &match q["type"].as_str().unwrap_or("short") {
            "long" => format!("<label for=q{id}>{label}{}</label><textarea id=q{id} name=q_{id} maxlength=4000{req}>{v}</textarea>", mark(required)),
            "email" => format!("<label for=q{id}>{label}{}</label><input id=q{id} name=q_{id} type=email maxlength=200 autocomplete=email value=\"{v}\"{req}>", mark(required)),
            "number" => format!("<label for=q{id}>{label}{}</label><input id=q{id} name=q_{id} type=number step=any value=\"{v}\"{req}>", mark(required)),
            "date" => format!("<label for=q{id}>{label}{}</label><input id=q{id} name=q_{id} type=date value=\"{v}\"{req}>", mark(required)),
            kind @ ("choice" | "checks") => {
                let input = if kind == "choice" { "radio" } else { "checkbox" };
                let mut s = format!("<fieldset><legend>{label}{}</legend>", mark(required));
                for (i, o) in options.iter().enumerate() {
                    // A radio group is required as a whole; a set of boxes can't say "at least one" without a script.
                    let r = if kind == "choice" && required { " required" } else { "" };
                    let c = if picked.contains(&i.to_string().as_str()) { " checked" } else { "" };
                    s += &format!("<label><input type={input} name=q_{id} value={i}{r}{c}>{}</label>", esc(o.as_str().unwrap_or("")));
                }
                s + "</fieldset>"
            }
            _ => format!("<label for=q{id}>{label}{}</label><input id=q{id} name=q_{id} maxlength=200 value=\"{v}\"{req}>", mark(required)),
        };
    }
    if files {
        let note = word(f, "filesNote", "up to {n} files, {mb} MB each").replace("{n}", &MAX_FILES.to_string()).replace("{mb}", &f["fileMb"].as_u64().unwrap_or(FILE_MB).to_string());
        h += &format!("<label for=f>{} <small>({})</small></label><input id=f type=file name=files multiple>", esc(word(f, "files", "Attach files")), esc(&note));
    }
    h + &format!("<input class=hp name=website tabindex=-1 autocomplete=off aria-hidden=true><button>{}</button></form>", esc(word(f, "send", "Send")))
}

/// GET /form/{token}: the form, for anyone with the link.
pub async fn show_form(State(app): State<App>, Path(token): Path<String>) -> Response {
    let db = app.db.lock().unwrap();
    let Some((board, mut f)) = find_form(&db, &token) else { return StatusCode::NOT_FOUND.into_response() };
    f["fileMb"] = json!((file_cap(&app) / (1024 * 1024)).max(1));
    page(&f, &top(&db, &board, &f, &token), &form_html(&f, "", None), StatusCode::OK)
}

/// GET /form/{token}/logo
pub async fn logo(State(app): State<App>, Path(token): Path<String>) -> Response {
    let rel = {
        let db = app.db.lock().unwrap();
        find_form(&db, &token).and_then(|(_, f)| f["look"]["logo"].as_str().map(str::to_string))
    };
    let Some((rel, mime)) = rel.and_then(|r| picture_type(&r).map(|m| (r, m))) else { return StatusCode::NOT_FOUND.into_response() };
    let Some(path) = files::attachment_path(&app, &rel) else { return StatusCode::NOT_FOUND.into_response() };
    match tokio::fs::read(&path).await {
        Ok(bytes) => ([(header::CONTENT_TYPE, mime), (header::CACHE_CONTROL, "public, max-age=300"), (header::X_CONTENT_TYPE_OPTIONS, "nosniff"), (header::CONTENT_SECURITY_POLICY, "sandbox")], bytes).into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

/// What came in: the fields (a box ticked twice comes twice) and any files.
struct Sent {
    fields: Vec<(String, String)>,
    files: Vec<(String, Bytes)>,
}

impl Sent {
    fn get(&self, k: &str, n: usize) -> String {
        self.fields.iter().find(|(key, _)| key == k).map(|(_, v)| v.trim().chars().take(n).collect()).unwrap_or_default()
    }
    fn all(&self, k: &str) -> Vec<&str> {
        self.fields.iter().filter(|(key, _)| key == k).map(|(_, v)| v.as_str()).collect()
    }
}

/// A plain HTML form (`a=b&c=d`).
fn url_fields(body: &[u8]) -> Vec<(String, String)> {
    String::from_utf8_lossy(body)
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .map(|(k, v)| (files::percent_decode(&k.replace('+', " ")), files::percent_decode(&v.replace('+', " "))))
        .collect()
}

enum Refused {
    /// Show the form again with this message, and what had arrived.
    Say(String, Sent),
    Status(StatusCode),
}

async fn read_sent(req: Request, app: &App, f: &Value) -> Result<Sent, Refused> {
    let multipart = req.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).is_some_and(|c| c.starts_with("multipart/form-data"));
    if !multipart {
        let body = axum::body::to_bytes(req.into_body(), 60_000).await.map_err(|_| Refused::Status(StatusCode::PAYLOAD_TOO_LARGE))?;
        return Ok(Sent { fields: url_fields(&body), files: vec![] });
    }
    let mut mp = Multipart::from_request(req, app).await.map_err(|_| Refused::Status(StatusCode::BAD_REQUEST))?;
    let mut sent = Sent { fields: vec![], files: vec![] };
    let cap = file_cap(app);
    // Only files (one box, set to a file) or fields: a file-sized "field" isn't read.
    loop {
        let mut field = match mp.next_field().await {
            Ok(Some(field)) => field,
            Ok(None) => break,
            Err(_) => return Err(Refused::Say("The form didn't arrive whole. Please try again.".into(), sent)),
        };
        let name = field.name().unwrap_or("").to_string();
        if name == "files" && f["files"] == true {
            let file = field.file_name().unwrap_or("").to_string();
            let mut buf: Vec<u8> = vec![];
            loop {
                match field.chunk().await {
                    Ok(Some(chunk)) if buf.len() as u64 + chunk.len() as u64 > cap => {
                        let mb = (cap / (1024 * 1024)).max(1).to_string();
                        let msg = word(f, "tooBig", "{file} is too big: each file can be {mb} MB at most.").replace("{file}", &file).replace("{mb}", &mb);
                        return Err(Refused::Say(msg, sent));
                    }
                    Ok(Some(chunk)) => buf.extend_from_slice(&chunk),
                    Ok(None) => break,
                    Err(_) => return Err(Refused::Say("The form didn't arrive whole. Please try again.".into(), sent)),
                }
            }
            // An empty file box still sends an empty part.
            if file.is_empty() && buf.is_empty() {
                continue;
            }
            if sent.files.len() >= MAX_FILES {
                return Err(Refused::Say(format!("Please attach {MAX_FILES} files at most."), sent));
            }
            sent.files.push((file, Bytes::from(buf)));
        } else if name != "files" && sent.fields.len() < 200 {
            let mut v: Vec<u8> = vec![];
            while let Ok(Some(chunk)) = field.chunk().await {
                if v.len() + chunk.len() > 20_000 {
                    return Err(Refused::Status(StatusCode::PAYLOAD_TOO_LARGE));
                }
                v.extend_from_slice(&chunk);
            }
            sent.fields.push((name, String::from_utf8_lossy(&v).chars().take(5000).collect()));
        }
    }
    Ok(sent)
}

/// The day `n` days from today, as YYYY-MM-DD.
fn day_after(n: i64) -> String {
    let (y, m, d) = crate::civil_from_days(now().div_euclid(86_400) + n);
    format!("{y:04}-{m:02}-{d:02}")
}

/// One question's answer: the words for the card, and the value for the field it fills in (if any).
fn answer(f: &Value, q: &Value, sent: &Sent, field_type: Option<&str>, field: Option<&Value>) -> Result<(String, Option<Value>), String> {
    let id = q["id"].as_str().unwrap_or("");
    let key = format!("q_{id}");
    let options: Vec<&str> = q["options"].as_array().into_iter().flatten().filter_map(|o| o.as_str()).collect();
    let label = q["label"].as_str().unwrap_or("");
    let missing = || word(f, "missing", "Please answer \u{201c}{q}\u{201d}.").replace("{q}", label);
    let (words, value) = match q["type"].as_str().unwrap_or("short") {
        "choice" => {
            let pick = sent.get(&key, 4).parse::<usize>().ok().and_then(|i| options.get(i).copied()).unwrap_or("");
            let value = match field_type {
                // A choice field keeps the option's id: the one with the same name.
                Some("select") => field.and_then(|f| f["options"].as_array()?.iter().find(|o| o["label"] == pick)?.get("id").cloned()),
                _ => Some(json!(pick)),
            };
            (pick.to_string(), value.filter(|_| !pick.is_empty()))
        }
        "checks" => {
            let picked: Vec<&str> = sent.all(&key).iter().filter_map(|v| v.parse::<usize>().ok().and_then(|i| options.get(i).copied())).collect();
            let words = picked.join(", ");
            let value = match field_type {
                Some("checkbox") => Some(json!(!picked.is_empty())),
                _ => (!picked.is_empty()).then(|| json!(words)),
            };
            (words, value)
        }
        "number" => {
            let s = sent.get(&key, 40);
            if s.is_empty() {
                (s, None)
            } else {
                let n: f64 = s.replace(',', ".").parse().map_err(|_| format!("\u{201c}{label}\u{201d} needs a number."))?;
                (s, n.is_finite().then(|| json!(n)))
            }
        }
        "date" => {
            let s = sent.get(&key, 10);
            let ok = s.len() == 10 && s.as_bytes()[4] == b'-' && s.as_bytes()[7] == b'-' && s.chars().filter(char::is_ascii_digit).count() == 8;
            if !s.is_empty() && !ok {
                return Err(format!("\u{201c}{label}\u{201d} needs a date."));
            }
            (s.clone(), ok.then(|| json!(s)))
        }
        "email" => {
            let s = sent.get(&key, 200);
            if !s.is_empty() && !(s.contains('@') && !s.contains(char::is_whitespace)) {
                return Err(format!("\u{201c}{label}\u{201d} needs an email address."));
            }
            (s.clone(), (!s.is_empty()).then(|| json!(s)))
        }
        kind => {
            let s = sent.get(&key, if kind == "long" { 4000 } else { 200 });
            (s.clone(), (!s.is_empty()).then(|| json!(s)))
        }
    };
    if q["required"] == true && words.is_empty() {
        return Err(missing());
    }
    Ok((words, value))
}

/// "Size: Big", or "Which room? Studio" for a question that already ends in a mark.
fn line(label: &str, answer: &str) -> String {
    let label = label.trim_end_matches(':');
    if label.ends_with(['?', '!']) { format!("{label} {answer}") } else { format!("{label}: {answer}") }
}

/// Typed by a stranger: shown as plain text, never as formatting (it could hide a link).
fn plain(text: &str) -> String {
    text.lines().map(|l| format!("    {l}\n")).collect()
}

/// POST /form/{token}: a new card in the form's bucket.
pub async fn send_form(State(app): State<App>, Path(token): Path<String>, req: Request) -> Response {
    let Some((board, mut form)) = find_form(&app.db.lock().unwrap(), &token) else { return StatusCode::NOT_FOUND.into_response() };
    form["fileMb"] = json!((file_cap(&app) / (1024 * 1024)).max(1));
    let top_html = top(&app.db.lock().unwrap(), &board, &form, &token);
    let sent = match read_sent(req, &app, &form).await {
        Ok(s) => s,
        Err(Refused::Say(msg, sent)) => return page(&form, &top_html, &form_html(&form, &msg, Some(&sent)), StatusCode::BAD_REQUEST),
        Err(Refused::Status(s)) => return s.into_response(),
    };
    match take(&app, &board, &form, &sent).await {
        Ok(_) => page(&form, &top_html, &format!("<p>{}</p><p><a href=\"\">{}</a></p>", esc(word(&form, "thanks", "Thanks, we got it!")), esc(word(&form, "another", "Send another"))), StatusCode::OK),
        // The form again with the message, filled in with what was sent.
        Err((status, msg)) => {
            let msg = if sent.files.is_empty() { msg } else { format!("{msg} {}", word(&form, "filesAgain", "Please attach your files again.")) };
            page(&form, &top_html, &form_html(&form, &msg, Some(&sent)), status)
        }
    }
}

/// Checks what was sent and makes the card. `Ok(None)`: a robot filled it in, so nothing was made.
async fn take(app: &App, board: &str, form: &Value, sent: &Sent) -> Result<Option<String>, (StatusCode, String)> {
    let bad = |msg: &str| Err((StatusCode::BAD_REQUEST, msg.to_string()));
    let name = if form["name"] == "off" { String::new() } else { sent.get("name", 80) };
    let what = sent.get("what", 200);
    let details = if form["details"] == false { String::new() } else { sent.get("details", 4000) };
    // Filled in by a robot: say thanks and drop it.
    if !sent.get("website", 10).is_empty() {
        return Ok(None);
    }
    if what.is_empty() || (name.is_empty() && form["name"].as_str().unwrap_or("required") == "required") {
        return bad("Please fill in everything marked *.");
    }
    let b = board_data(&app.db.lock().unwrap(), board);
    let board_fields: Vec<Value> = b["fields"].as_array().cloned().unwrap_or_default();
    let mut lines = vec![];
    if !name.is_empty() {
        lines.push(line(word(form, "from", "From"), &name));
    }
    let mut values = Map::new();
    for q in form["questions"].as_array().into_iter().flatten() {
        let field = q["field"].as_str().and_then(|id| board_fields.iter().find(|f| f["id"] == id));
        match answer(form, q, sent, field.and_then(|f| f["type"].as_str()), field) {
            Ok((words, value)) => {
                if !words.is_empty() {
                    lines.push(line(q["label"].as_str().unwrap_or(""), &words));
                }
                if let (Some(f), Some(v)) = (field, value) {
                    values.insert(f["id"].as_str().unwrap_or("").into(), v);
                }
            }
            Err(msg) => return bad(&msg),
        }
    }
    let incoming: u64 = sent.files.iter().map(|(_, b)| b.len() as u64).sum();
    {
        let db = app.db.lock().unwrap();
        let hour_ms = (now() - 3600) * 1000;
        let recent: i64 = db
            .query_row(
                "SELECT COUNT(*) FROM cards WHERE board_id = ? AND id LIKE 'form-%' AND CAST(json_extract(data, '$.createdAt') AS INTEGER) > ?",
                params![board, hour_ms],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if recent >= HOURLY_REQUESTS {
            return Err((StatusCode::TOO_MANY_REQUESTS, word(form, "busy", "Too many requests right now. Please try again in an hour.").to_string()));
        }
        if incoming > 0 && form_bytes_lately(app, &db, board) + incoming > HOURLY_BYTES {
            return Err((StatusCode::TOO_MANY_REQUESTS, "Too many files were sent here in the last hour. Please try again later, or send it without files.".into()));
        }
    }
    // Files first (outside the lock), then the card that holds them.
    let mut attached = vec![];
    let ms = now() * 1000;
    for (file, bytes) in &sent.files {
        match files::store_bytes(app, file, bytes, &format!("form:{board}")).await {
            Ok(rel) => attached.push(json!({ "id": random_hex(6), "name": if file.is_empty() { "file" } else { file }, "url": rel, "size": bytes.len(), "addedAt": ms, "stored": true })),
            Err(e) => {
                for a in &attached {
                    files::remove_upload(app, a["url"].as_str().unwrap_or("")).await;
                }
                let msg = if crate::out_of_space(&e) { "This server is out of space, so it can't take files right now. Please send it without files." } else { "Your files couldn't be saved. Please try again." };
                return Err((StatusCode::INSUFFICIENT_STORAGE, msg.into()));
            }
        }
    }
    let request = Request_ { name, what: &what, lines: &lines, details: &details, values, attached: &attached, ms };
    match save_request(app, board, form, request) {
        Ok(id) => Ok(Some(id)),
        Err(msg) => {
            for a in &attached {
                files::remove_upload(app, a["url"].as_str().unwrap_or("")).await;
            }
            Err((StatusCode::INTERNAL_SERVER_ERROR, msg.into()))
        }
    }
}

/// JSON for other apps' pages: any site may read it (nothing private is in it, and no one is signed in).
fn open_json(status: StatusCode, v: Value) -> Response {
    (status, [(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*"), (header::CACHE_CONTROL, "no-store"), (header::X_CONTENT_TYPE_OPTIONS, "nosniff")], Json(v)).into_response()
}

fn no_form() -> Response {
    open_json(StatusCode::NOT_FOUND, json!({ "ok": false, "error": "This form is off, or the link is wrong." }))
}

/// OPTIONS /form/{token}/json and /info: lets another site's page send JSON here.
pub async fn form_preflight() -> Response {
    (
        StatusCode::NO_CONTENT,
        [
            (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*"),
            (header::ACCESS_CONTROL_ALLOW_METHODS, "GET, POST, OPTIONS"),
            (header::ACCESS_CONTROL_ALLOW_HEADERS, "content-type"),
            (header::ACCESS_CONTROL_MAX_AGE, "86400"),
        ],
    )
        .into_response()
}

/// How big a picture sent as JSON may be, in bytes.
fn picture_cap(app: &App) -> u64 {
    (PICTURE_MB * 1024 * 1024).min(app.max_upload)
}

/// GET /form/{token}/info: what the form asks, for an app that fills it in for someone.
/// Only what the public page already shows. `picture`: whether /json takes one, and `pictureMb` how big.
pub async fn form_info(State(app): State<App>, Path(token): Path<String>) -> Response {
    let Some((_, f)) = find_form(&app.db.lock().unwrap(), &token) else { return no_form() };
    let questions: Vec<Value> = f["questions"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|q| {
            let mut o = json!({ "id": q["id"], "label": q["label"], "type": q["type"].as_str().unwrap_or("short"), "required": q["required"] == true });
            if q["options"].is_array() {
                o["options"] = q["options"].clone();
            }
            o
        })
        .collect();
    open_json(
        StatusCode::OK,
        json!({
            "title": f["title"].as_str().unwrap_or(""), "intro": f["intro"].as_str().unwrap_or(""),
            "name": f["name"].as_str().unwrap_or("required"), "details": f["details"] != false,
            "labels": { "name": word(&f, "name", "Your name"), "what": word(&f, "what", "What do you need?"), "details": word(&f, "details", "Details (optional)") },
            "questions": questions, "picture": f["files"] == true, "pictureMb": (picture_cap(&app) / (1024 * 1024)).max(1)
        }),
    )
}

/// A picture sent as JSON: base64, or a data: address like a web page's canvas makes. It's what its first
/// bytes say it is, whatever the address claims, and it gets a plain name of our own.
fn json_picture(v: &Value, cap: u64) -> Result<(String, Bytes), (StatusCode, String)> {
    let bad = |msg: &str| Err((StatusCode::BAD_REQUEST, msg.to_string()));
    let Some(text) = v.as_str() else { return bad("\u{201c}picture\u{201d} needs to be base64 text, or a data: address.") };
    let text = if text.starts_with("data:") { text.split_once(";base64,").map(|(_, t)| t).unwrap_or("") } else { text };
    let Some(bytes) = crate::net::unb64(text).filter(|b| !b.is_empty()) else { return bad("That picture didn't arrive whole.") };
    if bytes.len() as u64 > cap {
        return Err((StatusCode::PAYLOAD_TOO_LARGE, format!("That picture is too big: {} MB at most.", (cap / (1024 * 1024)).max(1))));
    }
    let kind = match bytes.as_slice() {
        b if b.starts_with(b"\x89PNG\r\n\x1a\n") => "png",
        b if b.starts_with(b"\xff\xd8\xff") => "jpg",
        b if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") => "webp",
        _ => return bad("The picture has to be a PNG, JPEG or WebP."),
    };
    Ok((format!("picture.{kind}"), Bytes::from(bytes)))
}

/// One answer sent as JSON, as the fields the page would send: a choice is the option's number.
fn json_answer(q: &Value, v: &Value, fields: &mut Vec<(String, String)>) -> Result<(), String> {
    let key = format!("q_{}", q["id"].as_str().unwrap_or(""));
    let label = q["label"].as_str().unwrap_or("");
    let options: Vec<&str> = q["options"].as_array().into_iter().flatten().filter_map(|o| o.as_str()).collect();
    // An option by its words (any case) or its number.
    let pick = |v: &Value| -> Result<String, String> {
        let i = match v {
            Value::Number(n) => n.as_u64().map(|n| n as usize).filter(|&n| n < options.len()),
            Value::String(s) => options.iter().position(|o| o.trim().eq_ignore_ascii_case(s.trim())),
            _ => None,
        };
        i.map(|i| i.to_string()).ok_or_else(|| format!("\u{201c}{label}\u{201d} has no option {v}. It has: {}.", options.join(", ")))
    };
    match (q["type"].as_str().unwrap_or("short"), v) {
        (_, Value::Null) => {}
        ("choice", _) => fields.push((key, pick(v)?)),
        ("checks", Value::Array(a)) => {
            for x in a {
                fields.push((key.clone(), pick(x)?));
            }
        }
        ("checks", _) => fields.push((key, pick(v)?)),
        (_, Value::String(s)) => fields.push((key, s.chars().take(5000).collect())),
        (_, Value::Number(n)) => fields.push((key, n.to_string())),
        _ => return Err(format!("\u{201c}{label}\u{201d} needs text.")),
    }
    Ok(())
}

/// POST /form/{token}/json: the same as sending the form, from another app.
/// `{ name, what, details, answers: { questionId: value }, picture }`, answered with `{ ok, card }` or `{ ok: false, error }`.
/// `picture` (base64) only goes with a form that takes files.
pub async fn send_json(State(app): State<App>, Path(token): Path<String>, body: Bytes) -> Response {
    let Some((board, form)) = find_form(&app.db.lock().unwrap(), &token) else { return no_form() };
    let refuse = |status: StatusCode, msg: &str| open_json(status, json!({ "ok": false, "error": msg }));
    if body.len() > if form["files"] == true { JSON_LIMIT } else { JSON_WORDS } {
        return refuse(StatusCode::PAYLOAD_TOO_LARGE, "That's too long.");
    }
    let Ok(mut req) = serde_json::from_slice::<Value>(&body) else { return refuse(StatusCode::BAD_REQUEST, "Send JSON, like {\"what\": \"...\"}.") };
    let picture = req.as_object_mut().and_then(|o| o.remove("picture")).filter(|p| !p.is_null());
    if picture.is_some() && form["files"] != true {
        return refuse(StatusCode::BAD_REQUEST, "This form doesn't take pictures.");
    }
    if body.len() - picture.as_ref().and_then(|p| p.as_str()).map_or(0, str::len).min(body.len()) > JSON_WORDS {
        return refuse(StatusCode::PAYLOAD_TOO_LARGE, "That's too long.");
    }
    let mut sent_files = vec![];
    if let Some(p) = &picture {
        match json_picture(p, picture_cap(&app)) {
            Ok(file) => sent_files.push(file),
            Err((status, msg)) => return refuse(status, &msg),
        }
    }
    let mut fields = vec![];
    for k in ["name", "what", "details", "website"] {
        if let Some(s) = req[k].as_str() {
            fields.push((k.to_string(), s.chars().take(5000).collect()));
        }
    }
    for q in form["questions"].as_array().into_iter().flatten() {
        if let Some(v) = q["id"].as_str().and_then(|id| req["answers"].get(id)) {
            if let Err(msg) = json_answer(q, v, &mut fields) {
                return refuse(StatusCode::BAD_REQUEST, &msg);
            }
        }
    }
    match take(&app, &board, &form, &Sent { fields, files: sent_files }).await {
        Ok(card) => open_json(StatusCode::OK, json!({ "ok": true, "card": card })),
        Err((status, msg)) => refuse(status, &msg),
    }
}

/// What someone sent, ready to become a card.
struct Request_<'a> {
    name: String,
    what: &'a str,
    lines: &'a [String],
    details: &'a str,
    values: Map<String, Value>,
    attached: &'a [Value],
    ms: i64,
}

/// The new card, and the people who hear about it.
fn save_request(app: &App, board: &str, form: &Value, r: Request_) -> Result<String, &'static str> {
    let Request_ { name, what, lines, details, values, attached, ms } = r;
    let b = board_data(&app.db.lock().unwrap(), board);
    let db = app.db.lock().unwrap();
    let list = form["listId"].as_str().unwrap_or("");
    if db.query_row("SELECT 1 FROM lists WHERE id = ? AND board_id = ?", params![list, board], |_| Ok(())).is_err() {
        return Err("This form's bucket is gone, so it can't take requests right now.");
    }
    let order: f64 = {
        let mut st = db.prepare("SELECT data FROM cards WHERE board_id = ?").unwrap();
        let min = st.query_map([board], |r| r.get::<_, String>(0)).unwrap().flatten().filter_map(|d| serde_json::from_str::<Value>(&d).ok()).filter(|c| c["listId"] == list).filter_map(|c| c["order"].as_f64()).fold(0.0, f64::min);
        min - 1.0
    };
    let mut text = plain(&lines.join("\n"));
    if !details.is_empty() {
        text += &format!("\n{}", plain(details));
    }
    let d = &form["defaults"];
    // People and labels as they are now (someone may have left, a label may be gone).
    let members: Vec<db::Member> = db::members(&db, board).unwrap_or_default();
    let assignees: Vec<&str> = d["assignees"].as_array().into_iter().flatten().filter_map(|a| a.as_str()).filter(|a| members.iter().any(|m| m.display_name == *a)).collect();
    let label_ids: Vec<&Value> = d["labelIds"].as_array().into_iter().flatten().filter(|l| b["labels"].as_array().into_iter().flatten().any(|x| x["id"] == **l)).collect();
    let card = json!({
        "id": format!("form-{}", random_hex(8)), "boardId": board, "listId": list, "title": social::filter(&db, what),
        "description": social::filter(&db, &text).trim_end(),
        "labelIds": label_ids, "priority": d["priority"].as_str().unwrap_or("medium"), "progress": "notStarted", "startDate": null,
        "dueDate": d["dueDays"].as_i64().map(day_after), "checklist": [], "attachments": attached, "comments": [],
        "assignees": assignees, "links": [], "recurrence": null, "cover": null, "coverImage": null, "coverSize": "strip",
        "activity": [{ "at": ms, "kind": "created", "by": if name.is_empty() { form["title"].as_str().filter(|t| !t.is_empty()).unwrap_or("Request form").to_string() } else { name.clone() } }],
        "time": [], "estimate": null, "reminder": null, "fields": values, "order": order, "archived": false, "createdAt": ms, "updatedAt": ms, "completedAt": null
    });
    if db.execute("INSERT INTO cards (id, board_id, data, updated) VALUES (?, ?, ?, ?)", params![card["id"].as_str(), board, card.to_string(), now()]).is_err() {
        return Err("This server couldn't save your request just now. Please try again.");
    }
    crate::sync::send_ops(app, &db, "", &[], &[], std::slice::from_ref(&card), &json!({ "lists": [], "cards": [], "boards": [] }), &db::member_ids(&db, board).unwrap_or_default());
    // The owner hears about it, and so does everyone it's assigned to.
    let from = db::User { id: String::new(), username: String::new(), display_name: if name.is_empty() { "Someone".into() } else { name }, is_admin: false, disabled: false, created: 0, last_login: None };
    let mut told = std::collections::BTreeSet::new();
    let owner = db::board_owner(&db, board).ok().flatten();
    for m in owner.iter().cloned().chain(members.iter().filter(|m| assignees.contains(&m.display_name.as_str())).map(|m| m.user_id.clone())) {
        if told.insert(m.clone()) {
            social::notify(app, &db, &m, "request", board, card["id"].as_str(), &from, "");
        }
    }
    Ok(card["id"].as_str().unwrap_or("").to_string())
}

/// How much a board's form took in files in the last hour.
fn form_bytes_lately(app: &App, db: &Connection, board: &str) -> u64 {
    let mut st = db.prepare("SELECT rel FROM attachments WHERE uploader = ? AND created > ?").unwrap();
    let rels: Vec<String> = st.query_map(params![format!("form:{board}"), now() - 3600], |r| r.get(0)).unwrap().flatten().collect();
    rels.iter().filter_map(|r| files::attachment_path(app, r)).filter_map(|p| std::fs::metadata(p).ok()).map(|m| m.len()).sum()
}
