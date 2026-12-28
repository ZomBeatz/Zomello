//! End-to-end checks of the server's rules, run against the real router with a fresh database:
//! accounts, sign-in limits, who can see and change which board, sharing, admin-only pages, and files.
//! `cargo test` in server/.

use crate::*;
use axum::body::Body;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tower::ServiceExt;

struct T {
    router: Router,
    app: App,
    _dir: TempDir,
}

/// A data folder that's removed when the test ends.
struct TempDir(PathBuf);
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Res {
    status: u16,
    cookie: Option<String>,
    text: String,
}
impl Res {
    fn json(&self) -> Value {
        serde_json::from_str(&self.text).unwrap_or(Value::Null)
    }
    fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }
}

impl T {
    fn new() -> T {
        T::with_code(None)
    }

    /// A server whose first account needs this setup code (as a real one does).
    fn with_code(code: Option<&str>) -> T {
        let dir = std::env::temp_dir().join(format!("zomello-test-{}", random_hex(8)));
        std::fs::create_dir_all(&dir).unwrap();
        let conn = db::open(&dir.join("zomello.db")).unwrap();
        let config = Config { data_dir: dir.clone(), port: 0, bind: "127.0.0.1".into(), tls: false, self_cert: false, public_url: None };
        let app: App = Arc::new(AppInner {
            db: Mutex::new(conn),
            config,
            tx: broadcast::channel(64).0,
            fails: Mutex::new(HashMap::new()),
            setup_code: code.map(str::to_string),
            max_upload: 1024 * 1024,
        });
        T { router: router(app.clone()), app, _dir: TempDir(dir) }
    }

    async fn req(&self, method: &str, path: &str, cookie: Option<&str>, body: Option<Value>, origin: Option<&str>) -> Res {
        let mut b = axum::http::Request::builder().method(method).uri(path).header("host", "zomello.test");
        if let Some(c) = cookie {
            b = b.header("cookie", c);
        }
        if let Some(o) = origin {
            b = b.header("origin", o);
        }
        let req = match body {
            Some(v) => b.header("content-type", "application/json").body(Body::from(v.to_string())).unwrap(),
            None => b.body(Body::empty()).unwrap(),
        };
        let res = self.router.clone().oneshot(req).await.unwrap();
        let status = res.status().as_u16();
        let cookie = res
            .headers()
            .get_all("set-cookie")
            .iter()
            .filter_map(|v| v.to_str().ok())
            .find(|v| v.starts_with("zomello_session=") && !v.starts_with("zomello_session=;"))
            .map(|v| v.split(';').next().unwrap().to_string());
        let text = String::from_utf8_lossy(&res.into_body().collect().await.unwrap().to_bytes()).to_string();
        Res { status, cookie, text }
    }
    async fn get(&self, path: &str, cookie: &str) -> Res {
        self.req("GET", path, Some(cookie), None, None).await
    }
    async fn post(&self, path: &str, cookie: &str, body: Value) -> Res {
        self.req("POST", path, Some(cookie), Some(body), Some("http://zomello.test")).await
    }
    async fn login(&self, user: &str, pass: &str) -> Res {
        self.req("POST", "/api/login", None, Some(json!({ "username": user, "password": pass })), None).await
    }

    /// First run: the admin account. Then two more people made by the admin.
    async fn people(&self) -> (String, String, String) {
        let r = self.req("POST", "/api/setup", None, Some(json!({ "username": "pat", "displayName": "Pat", "password": "secret-pass-1" })), None).await;
        assert!(r.ok(), "setup: {} {}", r.status, r.text);
        let pat = r.cookie.expect("setup signs in");
        for (u, n) in [("sam", "Sam"), ("alex", "Alex")] {
            let r = self.post("/api/admin/users", &pat, json!({ "username": u, "displayName": n, "password": format!("{u}-pass-123"), "isAdmin": false })).await;
            assert!(r.ok(), "create {u}: {} {}", r.status, r.text);
        }
        let sam = self.login("sam", "sam-pass-123").await.cookie.expect("sam signs in");
        let alex = self.login("alex", "alex-pass-123").await.cookie.expect("alex signs in");
        (pat, sam, alex)
    }

    /// A board with one bucket and one card, owned by `who`.
    async fn board(&self, who: &str, id: &str) {
        let r = self
            .post(
                "/api/sync",
                who,
                json!({ "client": "t", "upserts": {
                    "boards": [{ "id": id, "title": format!("Board {id}"), "color": "#f00" }],
                    "lists": [{ "id": format!("{id}-l"), "boardId": id, "title": "To do", "order": 0 }],
                    "cards": [{ "id": format!("{id}-c"), "boardId": id, "listId": format!("{id}-l"), "title": "Paint fence", "attachments": [] }]
                }}),
            )
            .await;
        assert!(r.ok(), "create board: {} {}", r.status, r.text);
    }

    async fn boards_of(&self, who: &str) -> Vec<String> {
        let d = self.get("/api/data", who).await.json();
        d["boards"].as_object().map(|m| m.keys().cloned().collect()).unwrap_or_default()
    }

    async fn card_title(&self, who: &str, id: &str) -> Option<String> {
        self.get("/api/data", who).await.json()["cards"][id]["title"].as_str().map(str::to_string)
    }

    /// `owner` invites `username`; `guest` accepts.
    async fn share(&self, owner: &str, board: &str, username: &str, guest: &str) {
        let r = self.post(&format!("/api/boards/{board}/invite"), owner, json!({ "username": username })).await;
        assert!(r.ok(), "invite: {} {}", r.status, r.text);
        let invites = self.get("/api/invites", guest).await.json();
        let id = invites[0]["id"].as_str().expect("an invitation").to_string();
        let r = self.post(&format!("/api/invites/{id}/accept"), guest, json!({})).await;
        assert!(r.ok(), "accept: {} {}", r.status, r.text);
    }
}

#[tokio::test]
async fn first_run_makes_one_admin_only() {
    let t = T::new();
    let s = t.req("GET", "/api/session", None, None, None).await.json();
    assert_eq!(s["setupNeeded"], true);
    t.people().await;
    let again = t.req("POST", "/api/setup", None, Some(json!({ "username": "x", "displayName": "X", "password": "another-pass-1" })), None).await;
    assert!(!again.ok(), "a second setup must be refused");
    assert_eq!(t.req("GET", "/api/session", None, None, None).await.json()["setupNeeded"], false);
}

#[tokio::test]
async fn sign_in_rules() {
    let t = T::new();
    t.people().await;
    assert!(t.login("SAM", "sam-pass-123").await.ok(), "usernames ignore letter case");
    assert!(!t.login("sam", "wrong").await.ok());
    assert!(!t.login("nobody", "whatever-1").await.ok());
    for _ in 0..6 {
        t.login("alex", "wrong").await;
    }
    assert!(!t.login("alex", "alex-pass-123").await.ok(), "after repeated wrong passwords, sign-in pauses even with the right one");
    let r = t.post("/api/admin/users", &t.login("pat", "secret-pass-1").await.cookie.unwrap(), json!({ "username": "shorty", "displayName": "S", "password": "short", "isAdmin": false })).await;
    assert!(!r.ok(), "passwords under 8 characters are refused");
}

#[tokio::test]
async fn boards_are_private_until_shared() {
    let t = T::new();
    let (pat, sam, alex) = t.people().await;
    t.board(&pat, "b1").await;

    assert!(!t.boards_of(&sam).await.contains(&"b1".to_string()), "others can't see a board");
    t.post("/api/sync", &sam, json!({ "upserts": { "cards": [{ "id": "b1-c", "boardId": "b1", "listId": "b1-l", "title": "HACKED" }] } })).await;
    assert_eq!(t.card_title(&pat, "b1-c").await.as_deref(), Some("Paint fence"), "others can't change a board's cards");
    t.post("/api/sync", &sam, json!({ "upserts": { "lists": [{ "id": "evil", "boardId": "b1", "title": "x", "order": 9 }] } })).await;
    let lists = t.get("/api/data", &pat).await.json()["lists"].clone();
    assert!(lists.get("evil").is_none(), "others can't add buckets to a board");

    t.share(&pat, "b1", "sam", &sam).await;
    assert!(t.boards_of(&sam).await.contains(&"b1".to_string()));
    let r = t.post("/api/sync", &sam, json!({ "upserts": { "cards": [{ "id": "b1-c", "boardId": "b1", "listId": "b1-l", "title": "Painted by Sam" }] } })).await;
    assert!(r.ok());
    assert_eq!(t.card_title(&pat, "b1-c").await.as_deref(), Some("Painted by Sam"), "members can change cards");

    t.post("/api/sync", &sam, json!({ "deletes": { "boards": ["b1"] } })).await;
    assert!(t.boards_of(&pat).await.contains(&"b1".to_string()), "only the owner deletes a board");

    let r = t.post("/api/boards/b1/invite", &sam, json!({ "username": "alex" })).await;
    assert!(!r.ok(), "only the owner invites");
    assert!(!t.boards_of(&alex).await.contains(&"b1".to_string()));

    // Moving a card onto a board you can't see is refused.
    t.board(&alex, "b2").await;
    t.post("/api/sync", &sam, json!({ "upserts": { "cards": [{ "id": "b1-c", "boardId": "b2", "listId": "b2-l", "title": "Moved" }] } })).await;
    assert_eq!(t.get("/api/data", &pat).await.json()["cards"]["b1-c"]["boardId"], "b1");

    assert!(t.post("/api/boards/b1/leave", &sam, json!({})).await.ok());
    assert!(!t.boards_of(&sam).await.contains(&"b1".to_string()), "leaving removes the board for that person");
}

#[tokio::test]
async fn view_only_and_check_off_members() {
    let t = T::new();
    let (pat, sam, alex) = t.people().await;
    t.board(&pat, "b1").await;
    for (name, role, cookie) in [("sam", "view", &sam), ("alex", "check", &alex)] {
        let r = t.post("/api/boards/b1/invite", &pat, json!({ "username": name, "role": role })).await;
        assert!(r.ok(), "invite: {} {}", r.status, r.text);
        let id = t.get("/api/invites", cookie).await.json()[0]["id"].as_str().unwrap().to_string();
        assert!(t.post(&format!("/api/invites/{id}/accept"), cookie, json!({})).await.ok());
    }
    let card = |title: &str, assignees: Value, progress: &str, comments: Value| {
        json!({ "client": "t", "upserts": { "cards": [{ "id": "b1-c", "boardId": "b1", "listId": "b1-l", "title": title,
            "attachments": [], "assignees": assignees, "progress": progress, "comments": comments }] } })
    };
    // A viewer sees the board but changes nothing, and can't add buckets.
    assert!(t.boards_of(&sam).await.contains(&"b1".to_string()));
    let r = t.post("/api/sync", &sam, card("Sam's title", json!([]), "notStarted", json!([]))).await.json();
    assert_eq!(r["rejected"].as_array().map(|a| a.len()), Some(1));
    let r = t.post("/api/sync", &sam, json!({ "client": "t", "upserts": { "lists": [{ "id": "x", "boardId": "b1", "title": "Mine" }] } })).await.json();
    assert_eq!(r["rejected"].as_array().map(|a| a.len()), Some(1));
    assert_eq!(t.card_title(&pat, "b1-c").await.as_deref(), Some("Paint fence"));

    // Neither may write the board's message, and both see it.
    let mut b = t.get("/api/data", &pat).await.json()["boards"]["b1"].clone();
    b["notice"] = json!({ "text": "Office closed Friday", "at": 1 });
    let r = t.post("/api/sync", &pat, json!({ "client": "t", "upserts": { "boards": [b.clone()] } })).await.json();
    assert_eq!(r["rejected"].as_array().map(|a| a.len()).unwrap_or(0), 0);
    for who in [&sam, &alex] {
        b["notice"] = json!({ "text": "Not theirs to say", "at": 2 });
        let r = t.post("/api/sync", who, json!({ "client": "t", "upserts": { "boards": [b.clone()] } })).await.json();
        assert_eq!(r["rejected"].as_array().map(|a| a.len()), Some(1));
        assert_eq!(t.get("/api/data", who).await.json()["boards"]["b1"]["notice"]["text"], "Office closed Friday");
    }

    // A checker comments anywhere, completes their own cards, and can't rename.
    t.post("/api/sync", &pat, card("Paint fence", json!(["Alex"]), "notStarted", json!([]))).await;
    t.post("/api/sync", &alex, card("Alex's title", json!(["Alex"]), "completed", json!([{ "id": "n1", "text": "Done!" }]))).await;
    let d = t.get("/api/data", &pat).await.json();
    let c = &d["cards"]["b1-c"];
    assert_eq!(c["title"], "Paint fence");
    assert_eq!(c["progress"], "completed");
    assert_eq!(c["comments"][0]["text"], "Done!");

    // The owner can change it; then the viewer may edit.
    assert!(!t.post("/api/boards/b1/members/x", &sam, json!({ "role": "member" })).await.ok(), "only the owner changes roles");
    let sam_id = t.get("/api/users", &pat).await.json().as_array().unwrap().iter().find(|u| u["username"] == "sam").unwrap()["id"].as_str().unwrap().to_string();
    assert!(t.post(&format!("/api/boards/b1/members/{sam_id}"), &pat, json!({ "role": "member" })).await.ok());
    t.post("/api/sync", &sam, card("Sam's title", json!(["Alex"]), "completed", json!([]))).await;
    assert_eq!(t.card_title(&pat, "b1-c").await.as_deref(), Some("Sam's title"));
}

#[tokio::test]
async fn admin_pages_and_turning_people_off() {
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    assert!(!t.get("/api/admin/users", &sam).await.ok(), "only admins see the Admin pages");
    assert!(!t.get("/api/admin/backup", &sam).await.ok());
    let users = t.get("/api/admin/users", &pat).await.json();
    let sam_id = users.as_array().unwrap().iter().find(|u| u["username"] == "sam").unwrap()["id"].as_str().unwrap().to_string();
    let r = t.req("PATCH", &format!("/api/admin/users/{sam_id}"), Some(&pat), Some(json!({ "disabled": true })), Some("http://zomello.test")).await;
    assert!(r.ok(), "{} {}", r.status, r.text);
    assert_eq!(t.get("/api/data", &sam).await.status, 401, "turning someone off ends their sessions");
    assert!(!t.login("sam", "sam-pass-123").await.ok(), "and they can't sign in");
    assert!(t.get("/api/admin/backup", &pat).await.ok());
}

#[tokio::test]
async fn other_sites_cant_make_changes() {
    let t = T::new();
    let (pat, _, _) = t.people().await;
    let r = t.req("POST", "/api/sync", Some(&pat), Some(json!({ "upserts": { "boards": [{ "id": "x", "title": "Evil" }] } })), Some("https://evil.example")).await;
    assert_eq!(r.status, 403);
    assert!(!t.boards_of(&pat).await.contains(&"x".to_string()));
    assert_eq!(t.req("GET", "/api/data", None, None, None).await.status, 401, "nothing without signing in");
}

#[tokio::test]
async fn files_only_for_people_on_the_board() {
    let t = T::new();
    let (pat, sam, alex) = t.people().await;
    t.board(&pat, "b1").await;
    let up = axum::http::Request::builder()
        .method("POST")
        .uri("/api/attachment")
        .header("host", "zomello.test")
        .header("origin", "http://zomello.test")
        .header("cookie", &pat)
        .header("x-name", "plan.txt")
        .body(Body::from("secret plan"))
        .unwrap();
    let res = t.router.clone().oneshot(up).await.unwrap();
    assert!(res.status().is_success());
    let rel = String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
    assert!(rel.starts_with("attachments/"));

    assert_eq!(t.get(&format!("/api/file/{rel}"), &pat).await.text, "secret plan", "the uploader can open it");
    assert!(!t.get(&format!("/api/file/{rel}"), &sam).await.ok(), "others can't, before it's on a shared board");

    t.post(
        "/api/sync",
        &pat,
        json!({ "upserts": { "cards": [{ "id": "b1-c", "boardId": "b1", "listId": "b1-l", "title": "Paint fence",
            "attachments": [{ "id": "a", "name": "plan.txt", "url": rel, "stored": true, "addedAt": 1 }] }] } }),
    )
    .await;
    t.share(&pat, "b1", "sam", &sam).await;
    assert!(t.get(&format!("/api/file/{rel}"), &sam).await.ok(), "people on the board can open its files");
    assert!(!t.get(&format!("/api/file/{rel}"), &alex).await.ok(), "people who aren't still can't");

    for bad in ["/api/file/../zomello.db", "/api/file/attachments/../zomello.db", "/api/file/%2e%2e/zomello.db"] {
        assert!(!t.get(bad, &pat).await.ok(), "{bad} must not escape the attachments folder");
    }
}

#[tokio::test]
async fn calendar_links_are_private_and_can_be_turned_off() {
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    t.board(&pat, "g").await;
    let r = t
        .post("/api/sync", &pat, json!({ "client": "t", "upserts": { "cards": [{ "id": "g-d", "boardId": "g", "listId": "g-l", "title": "Dentist", "dueDate": "2026-10-28", "startTime": "15:00", "dueTime": "16:00", "attachments": [] }] } }))
        .await;
    assert!(r.ok(), "{}", r.text);
    assert_eq!(t.get("/api/me/calendar-link", &pat).await.json()["on"], false);
    let path = t.post("/api/me/calendar-link", &pat, json!({})).await.json()["path"].as_str().unwrap().to_string();
    // No sign-in needed: the secret in the link is the key.
    let ics = t.req("GET", &path, None, None, None).await;
    assert_eq!(ics.status, 200);
    assert!(ics.text.contains("SUMMARY:Dentist") && ics.text.contains("DTSTART:20261028T150000"));
    // Someone else's calendar doesn't have it.
    let sams = t.post("/api/me/calendar-link", &sam, json!({})).await.json()["path"].as_str().unwrap().to_string();
    assert!(!t.req("GET", &sams, None, None, None).await.text.contains("Dentist"));
    // A new link turns the old one off, and so does turning it off.
    let newer = t.post("/api/me/calendar-link", &pat, json!({})).await.json()["path"].as_str().unwrap().to_string();
    assert_eq!(t.req("GET", &path, None, None, None).await.status, 404);
    assert_eq!(t.req("GET", &newer, None, None, None).await.status, 200);
    t.req("DELETE", "/api/me/calendar-link", Some(&pat), None, Some("http://zomello.test")).await;
    assert_eq!(t.req("GET", &newer, None, None, None).await.status, 404);
    assert_eq!(t.req("GET", "/calendar/nope.ics", None, None, None).await.status, 404);
}

impl T {
    async fn id_of(&self, who: &str) -> String {
        self.get("/api/session", who).await.json()["user"]["id"].as_str().unwrap().to_string()
    }
    async fn card(&self, who: &str, id: &str) -> Value {
        self.get("/api/data", who).await.json()["cards"][id].clone()
    }
    async fn save_card(&self, who: &str, card: &Value) -> Value {
        self.post("/api/sync", who, json!({ "upserts": { "cards": [card] } })).await.json()["rejected"].clone()
    }
}

#[tokio::test]
async fn roles_hide_buckets_and_limit_inviting() {
    let t = T::new();
    let (pat, sam, alex) = t.people().await;
    t.board(&pat, "b").await;
    t.post("/api/sync", &pat, json!({ "upserts": { "lists": [{ "id": "secret", "boardId": "b", "title": "Gifts" }],
        "cards": [{ "id": "gift", "boardId": "b", "listId": "secret", "title": "Surprise", "attachments": [{ "url": "attachments/x/y.png" }] }] } })).await;
    t.share(&pat, "b", "sam", &sam).await;
    assert!(t.post("/api/boards/b/options", &sam, json!({ "style": "roles" })).await.status == 403);
    // Switching style changes nothing for people already there.
    assert!(t.post("/api/boards/b/options", &pat, json!({ "style": "roles" })).await.ok());
    let d = t.get("/api/data", &sam).await.json();
    assert_eq!(d["boards"]["b"]["mine"]["level"], "edit");
    assert!(d["boards"]["b"]["roles"][0].get("rules").is_none());

    let roles = json!([
        { "id": "top", "name": "Lead", "rules": { "full": true, "invite": true } },
        { "id": "mid", "name": "Crew", "rules": { "otherBuckets": "work", "buckets": { "secret": "hidden" }, "comment": true, "details": true, "invite": true, "chat": "none" } },
        { "id": "low", "name": "Guest", "rules": { "otherBuckets": "see" } }
    ]);
    assert!(t.post("/api/boards/b/options", &pat, json!({ "roles": roles })).await.ok());
    let sam_id = t.id_of(&sam).await;
    assert!(t.post(&format!("/api/boards/b/members/{sam_id}"), &pat, json!({ "role": "r:mid" })).await.ok());
    let d = t.get("/api/data", &sam).await.json();
    assert!(d["cards"].get("gift").is_none() && d["lists"].get("secret").is_none() && d["cards"].get("b-c").is_some());
    // A hidden card can't be changed, deleted or followed, and a card can't be dropped in there.
    t.save_card(&sam, &json!({ "id": "gift", "boardId": "b", "listId": "b-l", "title": "Found" })).await;
    t.post("/api/sync", &sam, json!({ "deletes": { "cards": ["gift"] } })).await;
    assert_eq!(t.card(&pat, "gift").await["title"], "Surprise");
    assert_eq!(t.post("/api/cards/gift/watch", &sam, json!({})).await.status, 404);
    // They may invite, but only to roles below their own, and can't promote themselves.
    assert_eq!(t.post("/api/boards/b/invite", &sam, json!({ "username": "alex", "role": "r:top" })).await.status, 403);
    assert_eq!(t.post("/api/boards/b/invite", &sam, json!({ "username": "alex", "role": "r:mid" })).await.status, 403);
    assert_eq!(t.post("/api/boards/b/invite", &sam, json!({ "username": "alex" })).await.status, 403);
    assert_eq!(t.post(&format!("/api/boards/b/members/{sam_id}"), &sam, json!({ "role": "r:low" })).await.status, 403);
    assert!(t.post("/api/boards/b/invite", &sam, json!({ "username": "alex", "role": "r:low" })).await.ok());
    let _ = alex;
    // Simple would show the hidden bucket, so it's refused while someone has that role.
    assert_eq!(t.post("/api/boards/b/options", &pat, json!({ "style": "simple" })).await.status, 409);
}

#[tokio::test]
async fn live_changes_only_reach_people_who_can_see_them() {
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    t.board(&pat, "open").await;
    t.board(&pat, "mine").await;
    t.share(&pat, "open", "sam", &sam).await;
    let res = t.router.clone().oneshot(axum::http::Request::builder().uri("/api/events").header("cookie", &sam).body(Body::empty()).unwrap()).await.unwrap();
    let mut body = res.into_body();
    // One save that moves a card from the shared board to a private one, and changes the private board too.
    t.post("/api/sync", &pat, json!({ "upserts": { "boards": [{ "id": "mine", "title": "Top secret" }], "cards": [{ "id": "open-c", "boardId": "mine", "listId": "mine-l", "title": "Private now" }] } })).await;
    let mut got = String::new();
    while !got.contains("event: ops") {
        let f = tokio::time::timeout(std::time::Duration::from_secs(5), body.frame()).await.expect("an update").unwrap().unwrap();
        got.push_str(&String::from_utf8_lossy(f.data_ref().unwrap()));
    }
    assert!(got.contains("open-c") && !got.contains("Private now") && !got.contains("Top secret"), "{got}");
}

#[tokio::test]
async fn the_page_and_the_live_connection_name_the_same_build() {
    let t = T::new();
    let (pat, _, _) = t.people().await;
    let page = t.req("GET", "/", None, None, None).await.text;
    let res = t.router.clone().oneshot(axum::http::Request::builder().uri("/api/events").header("cookie", &pat).body(Body::empty()).unwrap()).await.unwrap();
    let f = tokio::time::timeout(std::time::Duration::from_secs(5), res.into_body().frame()).await.expect("a hello").unwrap().unwrap();
    let hello = String::from_utf8_lossy(f.data_ref().unwrap()).to_string();
    let build = crate::files::web_build();
    assert_eq!(build.len(), 16);
    assert!(hello.contains("event: hello") && hello.contains(build), "{hello}");
    assert!(page.contains(&format!("<meta name=\"zomello-build\" content=\"{build}\">")), "{page}");
}

#[tokio::test]
async fn notification_choices_keep_kinds_out_of_the_inbox() {
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    t.board(&pat, "b").await;
    t.share(&pat, "b", "sam", &sam).await;
    assert!(t.post("/api/boards/b/options", &pat, json!({ "chat": true })).await.ok());
    for who in [&pat, &sam] {
        assert!(t.post("/api/me/agree", who, json!({})).await.ok());
    }
    let pat_id = t.id_of(&pat).await;
    let kinds = || async { t.get("/api/social", &pat).await.json()["inbox"].as_array().unwrap().iter().map(|i| i["kind"].as_str().unwrap().to_string()).collect::<Vec<_>>() };
    let mention = || t.post("/api/boards/b/chat", &sam, json!({ "text": format!("look @[user:{pat_id}]") }));
    let set = |notify: Value| t.post("/api/sync", &pat, json!({ "user": { "settings": { "notify": notify } } }));

    // Off in Advanced: nothing in the inbox (the chat still counts the message).
    set(json!({ "mode": "advanced", "kinds": { "chatMention": "off" } })).await;
    mention().await;
    assert!(kinds().await.is_empty());
    assert_eq!(t.get("/api/social", &pat).await.json()["chats"]["b"], 1);
    // Back in Basic, the Advanced choices are kept but don't count.
    set(json!({ "mode": "basic", "kinds": { "chatMention": "off" } })).await;
    mention().await;
    assert_eq!(kinds().await, ["chat-mention"]);
    // "Inbox only" still puts it in the inbox; other kinds aren't touched.
    set(json!({ "mode": "advanced", "kinds": { "chatMention": "quiet", "assigned": "off" } })).await;
    mention().await;
    assert_eq!(kinds().await.len(), 2);
    let mut c = t.card(&sam, "b-c").await;
    c["assignees"] = json!(["Pat"]);
    t.save_card(&sam, &c).await;
    assert_eq!(kinds().await.len(), 2);
}

#[tokio::test]
async fn chat_inbox_blocking_and_reports() {
    let t = T::new();
    let (pat, sam, alex) = t.people().await;
    t.board(&pat, "b").await;
    t.share(&pat, "b", "sam", &sam).await;
    let (pat_id, sam_id) = (t.id_of(&pat).await, t.id_of(&sam).await);
    let say = |text: String| json!({ "text": text });
    assert_eq!(t.get("/api/boards/b/chat", &sam).await.status, 403); // off until turned on
    assert!(t.post("/api/boards/b/options", &pat, json!({ "chat": true })).await.ok());
    assert_eq!(t.post("/api/boards/b/chat", &sam, say("hi".into())).await.status, 403); // house rules first
    for who in [&pat, &sam, &alex] {
        assert!(t.post("/api/me/agree", who, json!({})).await.ok());
    }
    let m = t.post("/api/boards/b/chat", &sam, say(format!("hi @[user:{pat_id}]"))).await.json();
    let id = m["id"].as_i64().unwrap();
    assert_eq!(t.get("/api/boards/b/chat", &alex).await.status, 403);
    let s = t.get("/api/social", &pat).await.json();
    assert_eq!((s["inbox"][0]["kind"].as_str(), s["chats"]["b"].as_i64()), (Some("chat-mention"), Some(1)));
    assert_eq!(t.req("PATCH", &format!("/api/chat/{id}"), Some(&pat), Some(say("changed".into())), None).await.status, 403);
    assert!(t.post(&format!("/api/chat/{id}/react"), &pat, json!({ "emoji": "🔥" })).await.ok());
    assert_eq!(t.get("/api/boards/b/chat", &sam).await.json()["messages"][0]["reactions"][0]["users"][0], pat_id.as_str());

    // Blocked: no more notifications from them.
    t.post("/api/inbox/seen", &pat, json!({})).await;
    t.post(&format!("/api/users/{sam_id}/block"), &pat, json!({})).await;
    t.post("/api/boards/b/chat", &sam, say(format!("again @[user:{pat_id}]"))).await;
    let s = t.get("/api/social", &pat).await.json();
    assert_eq!((s["inbox"].as_array().unwrap().len(), s["chats"]["b"].as_i64()), (1, Some(0)));

    // Comments are signed by the server, and nobody can rewrite someone else's.
    let mut c = t.card(&sam, "b-c").await;
    c["comments"] = json!([{ "id": "x", "text": "mine", "author": "Pat", "authorId": pat_id }]);
    t.save_card(&sam, &c).await;
    let mut c = t.card(&pat, "b-c").await;
    assert_eq!((c["comments"][0]["author"].as_str(), c["comments"][0]["authorId"].as_str()), (Some("Sam"), Some(sam_id.as_str())));
    c["comments"][0]["text"] = json!("rewritten");
    t.save_card(&pat, &c).await;
    assert_eq!(t.card(&pat, "b-c").await["comments"][0]["text"], "mine");

    // Only people who can see it can report it; only admins see reports.
    assert_eq!(t.post("/api/report", &alex, json!({ "kind": "message", "id": id.to_string() })).await.status, 404);
    assert!(t.post("/api/report", &pat, json!({ "kind": "message", "id": id.to_string(), "reason": "spam" })).await.ok());
    assert_eq!(t.get("/api/admin/safety", &sam).await.status, 403);
    let r = t.get("/api/admin/safety", &pat).await.json()["reports"][0].clone();
    assert_eq!(r["about"], "Sam");
    assert!(t.post(&format!("/api/admin/reports/{}/remove", r["id"]), &pat, json!({})).await.ok());
    assert_eq!(t.get("/api/boards/b/chat", &sam).await.json()["messages"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn approvers_forms_and_join_links() {
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    t.board(&pat, "b").await;
    t.share(&pat, "b", "sam", &sam).await;
    let pat_id = t.id_of(&pat).await;
    t.post("/api/sync", &pat, json!({ "upserts": { "lists": [{ "id": "done", "boardId": "b", "title": "Done", "approvers": [pat_id] }] } })).await;
    let mut c = t.card(&sam, "b-c").await;
    c["listId"] = json!("done");
    c["progress"] = json!("completed");
    assert_eq!(t.save_card(&sam, &c).await.as_array().unwrap().len(), 1);
    assert_eq!(t.card(&pat, "b-c").await["listId"], "b-l");
    // Changing the bucket's settings doesn't get around it.
    t.post("/api/sync", &sam, json!({ "upserts": { "lists": [{ "id": "done", "boardId": "b", "title": "Finished" }] } })).await;
    let l = t.get("/api/data", &pat).await.json()["lists"]["done"].clone();
    assert_eq!((l["title"].as_str(), l["approvers"][0].as_str()), (Some("Finished"), Some(pat_id.as_str())));
    assert_eq!(t.save_card(&pat, &c).await, json!([]));

    assert_eq!(t.post("/api/boards/b/form", &sam, json!({ "listId": "b-l" })).await.status, 403);
    let f = t.post("/api/boards/b/form", &pat, json!({ "listId": "b-l", "title": "<b>Requests", "labels": { "name": "Your name", "thanks": "Thanks!" } })).await.json();
    let path = f["path"].as_str().unwrap().to_string();
    let page = t.req("GET", &path, None, None, None).await;
    assert!(page.ok() && page.text.contains("&lt;b&gt;Requests") && !page.text.contains("<b>Requests"));
    let send = |b: &'static str| {
        let r = axum::http::Request::builder().method("POST").uri(&path).header("content-type", "application/x-www-form-urlencoded").body(Body::from(b)).unwrap();
        t.router.clone().oneshot(r)
    };
    assert!(send("name=Kim&what=Fix+the+gate&details=It%27s+stuck&website=").await.unwrap().status().is_success());
    send("name=Bot&what=Buy+now&details=&website=spam").await.unwrap();
    let d = t.get("/api/data", &sam).await.json();
    let titles: Vec<&str> = d["cards"].as_object().unwrap().values().filter_map(|c| c["title"].as_str()).collect();
    assert!(titles.contains(&"Fix the gate") && !titles.contains(&"Buy now"), "{titles:?}");

    // One person may join with the link, and isn't an admin.
    assert_eq!(t.post("/api/admin/join", &sam, json!({ "people": 1, "days": 7 })).await.status, 403);
    let link = t.post("/api/admin/join", &pat, json!({ "people": 1, "days": 7 })).await.json();
    let token = link["path"].as_str().unwrap().rsplit('/').next().unwrap().to_string();
    let join = |token: &str, user: &str, name: &str| json!({ "token": token, "username": user, "displayName": name, "password": "longenough1" });
    assert_eq!(t.req("POST", "/api/join", None, Some(join("wrong", "kim", "Kim")), None).await.status, 403);
    assert_eq!(t.req("POST", "/api/join", None, Some(join(&token, "kim", "sam")), None).await.status, 409);
    let kim = t.req("POST", "/api/join", None, Some(join(&token, "kim", "Kim")), None).await;
    assert!(kim.ok());
    assert_eq!(t.get("/api/session", &kim.cookie.unwrap()).await.json()["user"]["isAdmin"], false);
    assert_eq!(t.req("POST", "/api/join", None, Some(join(&token, "lee", "Lee")), None).await.status, 403);
}

/// A multipart body, as a browser sends a form with files: (name, file name, content).
fn multipart(parts: &[(&str, Option<&str>, &[u8])]) -> (String, Vec<u8>) {
    let boundary = "----zomellotest7MA4YWxk";
    let mut body = vec![];
    for (name, file, data) in parts {
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        match file {
            Some(f) => body.extend_from_slice(format!("Content-Disposition: form-data; name=\"{name}\"; filename=\"{f}\"\r\nContent-Type: application/octet-stream\r\n\r\n").as_bytes()),
            None => body.extend_from_slice(format!("Content-Disposition: form-data; name=\"{name}\"\r\n\r\n").as_bytes()),
        }
        body.extend_from_slice(data);
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    (format!("multipart/form-data; boundary={boundary}"), body)
}

#[tokio::test]
async fn request_forms_ask_their_own_questions() {
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    t.board(&pat, "f").await;
    t.share(&pat, "f", "sam", &sam).await;
    let fields = json!([
        { "id": "fs", "name": "Size", "type": "select", "options": [{ "id": "o1", "label": "Small", "color": "#888" }, { "id": "o2", "label": "Big", "color": "#888" }], "showOnCard": true },
        { "id": "fn", "name": "Count", "type": "number", "options": [], "showOnCard": false },
        { "id": "fd", "name": "When", "type": "date", "options": [], "showOnCard": false },
        { "id": "fc", "name": "Wrapped", "type": "checkbox", "options": [], "showOnCard": false }
    ]);
    let r = t
        .post("/api/sync", &pat, json!({ "upserts": { "boards": [{ "id": "f", "title": "Shop", "color": "#f00", "icon": "🛒", "fields": fields, "labels": [{ "id": "lb1", "name": "Order", "color": "#f00" }] }] } }))
        .await;
    assert!(r.ok(), "{}", r.text);
    // A logo: a picture the owner uploaded.
    let up = |name: &'static str, body: &'static [u8], who: &str| {
        axum::http::Request::builder().method("POST").uri("/api/attachment").header("host", "zomello.test").header("origin", "http://zomello.test").header("cookie", who).header("x-name", name).body(Body::from(body)).unwrap()
    };
    let logo = String::from_utf8(t.router.clone().oneshot(up("logo.png", b"\x89PNG fake", &pat)).await.unwrap().into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
    let not_mine = String::from_utf8(t.router.clone().oneshot(up("sams.png", b"\x89PNG sam", &sam)).await.unwrap().into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
    let form = |logo: &str| json!({
        "listId": "f-l", "title": "Orders", "intro": "Tell us what you'd like.", "name": "optional", "files": true,
        "labels": { "what": "What would you like?", "missing": "Answer \u{201c}{q}\u{201d}, please." },
        "questions": [
            { "id": "size", "label": "Size", "type": "choice", "options": ["Small", "Big", "Big"], "required": true, "field": "fs" },
            { "id": "qty", "label": "How many", "type": "number", "field": "fn" },
            { "id": "when", "label": "When", "type": "date", "field": "fd" },
            { "id": "mail", "label": "Email", "type": "email", "required": true },
            { "id": "extra", "label": "Extras", "type": "checks", "options": ["Gift wrap", "Card"], "required": true, "field": "fc" },
            { "id": "x1", "label": "", "type": "short" },
            { "id": "x2", "label": "Nothing to pick", "type": "choice", "options": [] },
            { "id": "x3", "label": "Wrong kind", "type": "number", "field": "fs" }
        ],
        "defaults": { "labelIds": ["lb1", "nope"], "priority": "high", "assignees": ["Sam", "Nobody"], "dueDays": 3 },
        "look": { "color": "#ff8800", "logo": logo }
    });
    // Someone else's picture can't become the logo.
    let f = t.post("/api/boards/f/form", &pat, form(&not_mine)).await.json();
    assert!(f["look"]["logo"].is_null());
    let f = t.post("/api/boards/f/form", &pat, form(&logo)).await.json();
    let qs = f["questions"].as_array().unwrap();
    assert_eq!(qs.iter().map(|q| q["id"].as_str().unwrap()).collect::<Vec<_>>(), ["size", "qty", "when", "mail", "extra", "x3"], "empty questions are left out");
    assert_eq!(qs[0]["options"], json!(["Small", "Big"]));
    assert!(qs[5]["field"].is_null(), "a number can't fill in a choice field");
    assert_eq!((f["defaults"]["labelIds"].clone(), f["defaults"]["assignees"].clone()), (json!(["lb1"]), json!(["Sam"])));
    assert_eq!(f["fileMb"], 1, "files can't be bigger than this server takes");

    let path = f["path"].as_str().unwrap().to_string();
    let page = t.req("GET", &path, None, None, None).await.text;
    for bit in ["enctype=multipart/form-data", "--a:#ff8800", &format!("{path}/logo"), "name=q_size", "type=radio", "type=checkbox", "Tell us what"] {
        assert!(page.contains(bit), "{bit} in {page}");
    }
    let l = t.router.clone().oneshot(axum::http::Request::builder().uri(format!("{path}/logo")).body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(l.headers()["content-type"], "image/png");

    let send = |parts: &[(&str, Option<&str>, &[u8])]| {
        let (ct, body) = multipart(parts);
        let r = axum::http::Request::builder().method("POST").uri(&path).header("content-type", ct).body(Body::from(body)).unwrap();
        let router = t.router.clone();
        async move {
            let res = router.oneshot(r).await.unwrap();
            let status = res.status().as_u16();
            (status, String::from_utf8_lossy(&res.into_body().collect().await.unwrap().to_bytes()).to_string())
        }
    };
    let cards = || async { t.get("/api/data", &pat).await.json()["cards"].as_object().unwrap().values().filter(|c| c["id"].as_str().unwrap().starts_with("form-")).cloned().collect::<Vec<_>>() };

    // No box ticked: the page comes back with the answers still there.
    let (status, page) = send(&[("name", None, b"Kim"), ("what", None, b"A big cake"), ("q_size", None, b"1"), ("q_mail", None, b"kim@example.com"), ("files", Some(""), b"")]).await;
    assert_eq!(status, 400);
    assert!(page.contains("Answer \u{201c}Extras\u{201d}, please.") && page.contains("value=\"A big cake\"") && page.contains("value=1 required checked"), "{page}");
    // Too big for this server.
    let big = vec![b'x'; 1024 * 1024 + 10];
    let (status, page) = send(&[("what", None, b"Cake"), ("files", Some("huge.bin"), &big)]).await;
    assert!(status == 400 && page.contains("huge.bin is too big"), "{status} {page}");
    assert!(cards().await.is_empty());

    let (status, page) = send(&[
        ("name", None, b"Kim"),
        ("what", None, b"A big cake"),
        ("details", None, b"[click](http://bad.example)"),
        ("q_size", None, b"1"),
        ("q_qty", None, b"2,5"),
        ("q_when", None, b"2026-12-20"),
        ("q_mail", None, b"kim@example.com"),
        ("q_extra", None, b"0"),
        ("q_extra", None, b"1"),
        ("files", Some("note.txt"), b"two layers"),
        ("website", None, b""),
    ])
    .await;
    assert_eq!(status, 200, "{page}");
    let c = cards().await;
    assert_eq!(c.len(), 1);
    let c = &c[0];
    assert_eq!(c["title"], "A big cake");
    assert_eq!((c["fields"]["fs"].clone(), c["fields"]["fn"].clone(), c["fields"]["fd"].clone(), c["fields"]["fc"].clone()), (json!("o2"), json!(2.5), json!("2026-12-20"), json!(true)));
    assert_eq!((c["labelIds"].clone(), c["priority"].clone(), c["assignees"].clone()), (json!(["lb1"]), json!("high"), json!(["Sam"])));
    assert!(c["dueDate"].as_str().is_some_and(|d| d.len() == 10));
    let desc = c["description"].as_str().unwrap();
    assert!(desc.contains("    Size: Big") && desc.contains("    Extras: Gift wrap, Card") && desc.contains("    Email: kim@example.com"), "{desc}");
    assert!(desc.lines().all(|l| l.is_empty() || l.starts_with("    ")), "a stranger's words stay plain text: {desc}");
    let file = c["attachments"][0]["url"].as_str().unwrap();
    assert_eq!(c["attachments"][0]["name"], "note.txt");
    assert_eq!(t.get(&format!("/api/file/{file}"), &sam).await.text, "two layers", "people on the board can open it");
    // Sam was given it, so Sam hears about it.
    let inbox = t.get("/api/social", &sam).await.json();
    assert!(inbox["inbox"].as_array().unwrap().iter().any(|i| i["kind"] == "request"), "{inbox}");
    // A robot filling in the hidden box gets thanks, and no card.
    let (status, _) = send(&[("what", None, b"Buy now"), ("q_size", None, b"0"), ("q_mail", None, b"a@b.c"), ("q_extra", None, b"0"), ("website", None, b"spam")]).await;
    assert_eq!(status, 200);
    assert_eq!(cards().await.len(), 1);
}

#[tokio::test]
async fn teams_open_boards_and_invitations() {
    let t = T::new();
    let (pat, sam, alex) = t.people().await;
    let (sam_id, alex_id) = (t.id_of(&sam).await, t.id_of(&alex).await);
    t.board(&sam, "s").await;
    let inbox = |who: String| {
        let t = &t;
        async move { t.get("/api/social", &who).await.json()["inbox"].as_array().unwrap().iter().map(|i| i["kind"].as_str().unwrap().to_string()).collect::<Vec<_>>() }
    };
    let role_on = |who: String, board: &'static str| {
        let t = &t;
        async move { t.get(&format!("/api/boards/{board}/sharing"), &who).await.json()["members"].as_array().map(|m| m.iter().map(|m| (m["userId"].as_str().unwrap().to_string(), m["role"].as_str().unwrap().to_string(), m["team"].as_str().map(str::to_string))).collect::<Vec<_>>()) }
    };

    // Sam makes a team and adds Alex, who hears about it.
    let crew = t.post("/api/teams", &sam, json!({ "name": "  Crew " })).await.json();
    assert_eq!(crew["name"], "Crew");
    let crew_id = crew["id"].as_str().unwrap().to_string();
    assert_eq!(t.post("/api/teams", &alex, json!({ "name": "crew" })).await.status, 409, "names are unique");
    assert!(t.post(&format!("/api/teams/{crew_id}/people"), &sam, json!({ "username": "alex" })).await.ok());
    assert!(inbox(alex.clone()).await.contains(&"team".to_string()));
    assert_eq!(t.post(&format!("/api/teams/{crew_id}/people"), &alex, json!({ "username": "pat" })).await.status, 403, "only managers add people");

    // Sharing the board with the team puts Alex on it.
    assert!(t.post("/api/boards/s/teams", &sam, json!({ "teamId": crew_id, "role": "view" })).await.ok());
    assert!(t.boards_of(&alex).await.contains(&"s".to_string()));
    assert!(inbox(alex.clone()).await.contains(&"teamBoard".to_string()));
    let sharing = t.get("/api/boards/s/sharing", &sam).await.json();
    assert_eq!((sharing["teams"][0]["name"].as_str(), sharing["teams"][0]["people"].as_i64()), (Some("Crew"), Some(2)));
    assert!(role_on(sam.clone(), "s").await.unwrap().contains(&(alex_id.clone(), "view".into(), Some(crew_id.clone()))));
    assert_eq!(t.card_title(&alex, "s-c").await.as_deref(), Some("Paint fence"));
    // Through a team: leaving or being removed goes through the team.
    assert_eq!(t.post("/api/boards/s/leave", &alex, json!({})).await.status, 409);
    assert_eq!(t.req("DELETE", &format!("/api/boards/s/members/{alex_id}"), Some(&sam), None, Some("http://zomello.test")).await.status, 409);
    // A role of their own wins; taking it away leaves the team's.
    assert!(t.post(&format!("/api/boards/s/members/{alex_id}"), &sam, json!({ "role": "member" })).await.ok());
    assert!(role_on(sam.clone(), "s").await.unwrap().contains(&(alex_id.clone(), "member".into(), None)));
    assert!(t.req("DELETE", &format!("/api/boards/s/members/{alex_id}"), Some(&sam), None, Some("http://zomello.test")).await.ok());
    assert!(role_on(sam.clone(), "s").await.unwrap().contains(&(alex_id.clone(), "view".into(), Some(crew_id.clone()))));
    // In two teams: the better role.
    let leads = t.post("/api/teams", &sam, json!({ "name": "Leads" })).await.json()["id"].as_str().unwrap().to_string();
    t.post(&format!("/api/teams/{leads}/people"), &sam, json!({ "username": "alex" })).await;
    assert!(t.post("/api/boards/s/teams", &sam, json!({ "teamId": leads, "role": "check" })).await.ok());
    assert!(role_on(sam.clone(), "s").await.unwrap().contains(&(alex_id.clone(), "check".into(), Some(leads.clone()))));
    // Roles follow the board when it switches to its own roles.
    assert!(t.post("/api/boards/s/options", &sam, json!({ "style": "roles" })).await.ok());
    let teams = t.get("/api/boards/s/sharing", &sam).await.json()["teams"].clone();
    assert_eq!(teams.as_array().unwrap().iter().map(|t| t["role"].as_str().unwrap()).collect::<Vec<_>>(), ["r:viewer", "r:helper"]);
    assert!(role_on(sam.clone(), "s").await.unwrap().contains(&(alex_id.clone(), "r:helper".into(), Some(leads.clone()))));
    // Out of both teams: off the board.
    assert!(t.req("DELETE", &format!("/api/teams/{leads}"), Some(&sam), None, Some("http://zomello.test")).await.ok());
    assert!(t.req("DELETE", &format!("/api/teams/{crew_id}/people/{alex_id}"), Some(&alex), None, Some("http://zomello.test")).await.ok(), "people can leave a team");
    assert!(!t.boards_of(&alex).await.contains(&"s".to_string()));
    assert_eq!(t.req("DELETE", &format!("/api/teams/{crew_id}/people/{sam_id}"), Some(&sam), None, Some("http://zomello.test")).await.status, 200, "the last one out");
    assert_eq!(t.get("/api/teams", &sam).await.json(), json!([]));

    // An admin sees every team; someone who blocked you can't be added or invited by you.
    let pats = t.post("/api/teams", &pat, json!({ "name": "Office" })).await.json()["id"].as_str().unwrap().to_string();
    assert_eq!(t.get("/api/teams", &pat).await.json().as_array().unwrap().len(), 1);
    t.post(&format!("/api/users/{sam_id}/block"), &alex, json!({})).await;
    let mine = t.post("/api/teams", &sam, json!({ "name": "Mine" })).await.json()["id"].as_str().unwrap().to_string();
    assert_eq!(t.post(&format!("/api/teams/{mine}/people"), &sam, json!({ "username": "alex" })).await.status, 403);
    assert_eq!(t.post("/api/boards/s/invite", &sam, json!({ "username": "alex" })).await.status, 403);
    // Only teams you're in.
    assert_eq!(t.post("/api/boards/s/teams", &sam, json!({ "teamId": pats, "role": "r:viewer" })).await.status, 403);

    // Invitations wait in the inbox until they're answered or cancelled.
    t.board(&pat, "p").await;
    t.post("/api/boards/p/invite", &pat, json!({ "username": "sam" })).await;
    assert!(inbox(sam.clone()).await.contains(&"invite".to_string()));
    let id = t.get("/api/invites", &sam).await.json()[0]["id"].as_str().unwrap().to_string();
    assert!(t.req("DELETE", &format!("/api/invites/{id}"), Some(&pat), None, Some("http://zomello.test")).await.ok());
    assert!(!inbox(sam.clone()).await.contains(&"invite".to_string()));
    t.post("/api/boards/p/invite", &pat, json!({ "username": "sam" })).await;
    let id = t.get("/api/invites", &sam).await.json()[0]["id"].as_str().unwrap().to_string();
    assert!(t.post(&format!("/api/invites/{id}/accept"), &sam, json!({})).await.ok());
    assert!(!inbox(sam.clone()).await.contains(&"invite".to_string()));
    // An owner can only hand a board to someone on it.
    assert_eq!(t.post("/api/boards/s/transfer", &sam, json!({ "userId": t.id_of(&pat).await })).await.status, 400);

    // A board open to everyone on the server.
    t.board(&pat, "o").await;
    assert_eq!(t.post("/api/boards/o/open", &sam, json!({ "role": "check" })).await.status, 403);
    assert!(t.post("/api/boards/o/open", &pat, json!({ "role": "check" })).await.ok());
    let open = t.get("/api/open-boards", &alex).await.json();
    assert_eq!((open[0]["id"].as_str(), open[0]["joined"].as_bool(), open[0]["role"].as_str()), (Some("o"), Some(false), Some("check")));
    assert!(t.post("/api/boards/o/join", &alex, json!({})).await.ok());
    assert!(role_on(pat.clone(), "o").await.unwrap().contains(&(alex_id.clone(), "check".into(), None)));
    assert_eq!(t.get("/api/open-boards", &alex).await.json()[0]["joined"], true);
    assert!(t.post("/api/boards/o/open", &pat, json!({ "role": null })).await.ok());
    assert_eq!(t.get("/api/open-boards", &sam).await.json(), json!([]));
    assert_eq!(t.post("/api/boards/o/join", &sam, json!({})).await.status, 403);
    assert!(t.boards_of(&alex).await.contains(&"o".to_string()), "people who joined stay");
}

#[tokio::test]
async fn profiles_have_a_picture_a_color_and_a_line() {
    let t = T::new();
    let (pat, sam, alex) = t.people().await;
    let up = |name: &'static str, body: &'static [u8], who: &str| {
        axum::http::Request::builder().method("POST").uri("/api/attachment").header("host", "zomello.test").header("origin", "http://zomello.test").header("cookie", who).header("x-name", name).body(Body::from(body)).unwrap()
    };
    let text = |r: axum::response::Response| async move { String::from_utf8(r.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap() };
    let face = text(t.router.clone().oneshot(up("me.webp", b"RIFF fake", &sam)).await.unwrap()).await;
    let r = t.post("/api/me/profile", &sam, json!({ "avatar": face, "color": "#FF8800", "about": "  Drums,\n and coffee " })).await;
    assert!(r.ok(), "{}", r.text);
    assert_eq!(r.json(), json!({ "avatar": face, "color": "#ff8800", "about": "Drums, and coffee" }));
    // Everyone sees it, even someone who shares no board with Sam.
    let users = t.get("/api/users", &pat).await.json();
    let s = users.as_array().unwrap().iter().find(|u| u["username"] == "sam").unwrap().clone();
    assert_eq!((s["avatar"].as_str(), s["color"].as_str(), s["about"].as_str()), (Some(face.as_str()), Some("#ff8800"), Some("Drums, and coffee")));
    assert!(t.get(&format!("/api/file/{face}"), &alex).await.ok());
    // Only your own pictures, real colors, a short line; a bad name changes nothing.
    assert_eq!(t.post("/api/me/profile", &alex, json!({ "avatar": face })).await.status, 400);
    let doc = text(t.router.clone().oneshot(up("notes.txt", b"hello", &alex)).await.unwrap()).await;
    assert_eq!(t.post("/api/me/profile", &alex, json!({ "avatar": doc })).await.status, 400);
    assert_eq!(t.post("/api/me/profile", &sam, json!({ "color": "red" })).await.status, 400);
    assert_eq!(t.post("/api/me/profile", &sam, json!({ "about": "x".repeat(161) })).await.status, 400);
    assert_eq!(t.post("/api/me/profile", &sam, json!({ "displayName": "Pat", "about": "changed" })).await.status, 409);
    assert_eq!(t.post("/api/me/profile", &sam, json!({})).await.json()["about"], "Drums, and coffee");
    // A new picture: the old one is gone. None at all, and back to the usual color.
    let face2 = text(t.router.clone().oneshot(up("me2.png", b"\x89PNG new", &sam)).await.unwrap()).await;
    assert!(t.post("/api/me/profile", &sam, json!({ "avatar": face2 })).await.ok());
    assert!(!t.get(&format!("/api/file/{face}"), &sam).await.ok());
    assert_eq!(t.post("/api/me/profile", &sam, json!({ "avatar": "", "color": "", "about": "" })).await.json(), json!({ "avatar": null, "color": null, "about": "" }));
    assert!(!t.get(&format!("/api/file/{face2}"), &pat).await.ok());
}

#[tokio::test]
async fn storage_unused_files_twins_and_photos() {
    use crate::storage::{sweep, Sweep};
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    let up = |name: &'static str, body: &'static [u8], who: &str| {
        axum::http::Request::builder().method("POST").uri("/api/attachment").header("host", "zomello.test").header("origin", "http://zomello.test").header("cookie", who).header("x-name", name).body(Body::from(body)).unwrap()
    };
    let send = |name: &'static str, body: &'static [u8], who: String| {
        let r = t.router.clone();
        async move { String::from_utf8(r.oneshot(up(name, body, &who)).await.unwrap().into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap() }
    };
    let a = send("a.txt", b"the same bytes", sam.clone()).await;
    let b = send("b.txt", b"the same bytes", sam.clone()).await;
    let c = send("c.txt", b"nobody uses this", sam.clone()).await;
    let dir = t.app.config.data_dir.clone();
    // The same file twice is kept once.
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        assert_eq!(std::fs::metadata(dir.join(&a)).unwrap().ino(), std::fs::metadata(dir.join(&b)).unwrap().ino());
    }
    assert_eq!(std::fs::read(dir.join(&b)).unwrap(), b"the same bytes");
    for (id, file) in [("sa", &a), ("sb", &b)] {
        let card = json!({ "id": format!("{id}-c"), "boardId": id, "listId": format!("{id}-l"), "title": "Fence", "attachments": [{ "id": "x", "name": "a.txt", "url": file, "stored": true, "addedAt": 1 }] });
        let r = t.post("/api/sync", &sam, json!({ "client": "t", "upserts": { "boards": [{ "id": id, "title": id, "color": "#f00" }], "lists": [{ "id": format!("{id}-l"), "boardId": id, "title": "To do", "order": 0 }], "cards": [card] } })).await;
        assert!(r.ok(), "{}", r.text);
    }
    // Admins see what takes room; a file kept under two names counts once.
    assert_eq!(t.get("/api/admin/storage", &sam).await.status, 403);
    let st = t.get("/api/admin/storage", &pat).await.json();
    assert_eq!((st["unused"].as_u64(), st["unusedBytes"].as_u64(), st["files"].as_u64()), (Some(1), Some(16), Some(2)));
    #[cfg(unix)]
    assert_eq!(st["other"], 14);
    assert!(st["database"].as_u64().unwrap() > 0 && st["keepDays"] == 15);

    // A file nothing uses is noted, and removed only after 15 days unused.
    assert_eq!(sweep(&t.app, Sweep::Daily).await.removed, 0);
    assert!(dir.join(&c).exists());
    t.app.db.lock().unwrap().execute("UPDATE unused_files SET since = since - 14 * 86400", []).unwrap();
    assert_eq!(sweep(&t.app, Sweep::Daily).await.removed, 0);
    t.app.db.lock().unwrap().execute("UPDATE unused_files SET since = since - 2 * 86400", []).unwrap();
    let s = sweep(&t.app, Sweep::Daily).await;
    assert_eq!((s.removed, s.freed, s.unused), (1, 16, 0));
    assert!(!dir.join(&c).exists() && dir.join(&a).exists() && dir.join(&b).exists());

    // Used again before then: forgotten. Taking one of the twins off its card frees nothing (the other uses the bytes).
    t.post("/api/sync", &sam, json!({ "deletes": { "cards": ["sa-c"] } })).await;
    sweep(&t.app, Sweep::Daily).await;
    #[cfg(unix)]
    assert_eq!(t.get("/api/admin/storage", &pat).await.json()["unusedBytes"], 0);
    assert_eq!(t.app.db.lock().unwrap().query_row("SELECT COUNT(*) FROM unused_files", [], |r| r.get::<_, i64>(0)).unwrap(), 1);

    // "Remove now" leaves files sent in the last day (they may be about to be used).
    let d = send("d.txt", b"waiting in a chat box", sam.clone()).await;
    assert_eq!(t.post("/api/admin/storage/clean", &sam, json!({})).await.status, 403);
    let r = t.post("/api/admin/storage/clean", &pat, json!({})).await.json();
    assert_eq!(r["removed"], 0);
    t.app.db.lock().unwrap().execute("UPDATE attachments SET created = created - 2 * 86400", []).unwrap();
    let r = t.post("/api/admin/storage/clean", &pat, json!({})).await.json();
    assert_eq!(r["removed"], 2);
    assert!(!dir.join(&d).exists() && !dir.join(&a).exists() && dir.join(&b).exists());
    assert_eq!(std::fs::read(dir.join(&b)).unwrap(), b"the same bytes");

    // Big photos are made smaller unless an admin says otherwise.
    assert_eq!(t.get("/api/session", &sam).await.json()["shrinkPhotos"], true);
    assert_eq!(t.post("/api/admin/storage", &sam, json!({ "shrinkPhotos": false })).await.status, 403);
    assert!(t.post("/api/admin/storage", &pat, json!({ "shrinkPhotos": false })).await.ok());
    assert_eq!(t.get("/api/session", &sam).await.json()["shrinkPhotos"], false);
    assert_eq!(t.get("/api/admin/storage", &pat).await.json()["shrinkPhotos"], false);
}

#[tokio::test]
async fn backups_are_packed_and_put_back() {
    let t = T::new();
    let dir = t.app.config.data_dir.clone();
    let backups = dir.join("backups");
    std::fs::create_dir_all(&backups).unwrap();
    // Three real (small) databases, a day apart.
    for (day, title) in [("01", "first"), ("02", "second"), ("03", "third")] {
        let db = rusqlite::Connection::open(backups.join(format!("zomello-2026-12-{day}.db"))).unwrap();
        db.execute_batch(&format!("CREATE TABLE note (t TEXT); INSERT INTO note VALUES ('{title}');")).unwrap();
    }
    crate::storage::pack_backups(&t.app);
    let mut names = crate::admin::backup_names(&backups);
    names.sort();
    assert_eq!(names, ["zomello-2026-12-01.db.gz", "zomello-2026-12-02.db.gz", "zomello-2026-12-03.db"]);
    assert_eq!(crate::admin::list_backups(&t.app).len(), 3);

    // Not while the server has the database open.
    assert!(!super::restore(&dir, 1, Some(&"zomello-2026-12-01.db.gz".into())));
    // A stopped server's data folder: the packed backup goes back, and what it replaces is kept.
    let other = std::env::temp_dir().join(format!("zomello-test-{}", random_hex(8)));
    let _cleanup = TempDir(other.clone());
    std::fs::create_dir_all(other.join("backups")).unwrap();
    std::fs::copy(backups.join("zomello-2026-12-01.db.gz"), other.join("backups/zomello-2026-12-01.db.gz")).unwrap();
    std::fs::write(other.join("backups/broken.db"), b"not a database").unwrap();
    rusqlite::Connection::open(other.join("zomello.db")).unwrap().execute_batch("CREATE TABLE note (t TEXT); INSERT INTO note VALUES ('now');").unwrap();
    assert!(!super::restore(&other, 1, Some(&"broken.db".into())));
    assert!(!super::restore(&other, 1, Some(&"missing.db".into())));
    assert!(super::restore(&other, 1, Some(&"zomello-2026-12-01.db.gz".into())));
    let note = |p: PathBuf| rusqlite::Connection::open(p).unwrap().query_row("SELECT t FROM note", [], |r| r.get::<_, String>(0)).unwrap();
    assert_eq!(note(other.join("zomello.db")), "first");
    let kept = crate::admin::backup_names(&other.join("backups")).into_iter().find(|n| n.starts_with("zomello-before-restore-")).expect("the replaced database is kept");
    assert_eq!(note(other.join("backups").join(kept)), "now");
}

#[test]
fn full_disk_errors_are_recognised() {
    assert!(crate::out_of_space("database or disk is full"));
    assert!(crate::out_of_space("No space left on device (os error 28)"));
    assert!(!crate::out_of_space("UNIQUE constraint failed"));
}

#[tokio::test]
async fn a_new_server_needs_its_setup_code() {
    let t = T::with_code(Some("K7QF-2M9X"));
    let s = t.req("GET", "/api/session", None, None, None).await.json();
    assert_eq!((s["setupNeeded"].as_bool(), s["setupCode"].as_bool()), (Some(true), Some(true)));
    let setup = |code: &str| json!({ "username": "pat", "displayName": "Pat", "password": "secret-pass-1", "code": code });
    assert_eq!(t.req("POST", "/api/setup", None, Some(json!({ "username": "pat", "displayName": "Pat", "password": "secret-pass-1" })), None).await.status, 403, "no code, no admin");
    assert_eq!(t.req("POST", "/api/setup", None, Some(setup("K7QF-2M9Y")), None).await.status, 403);
    let r = t.req("POST", "/api/setup", None, Some(setup(" k7qf 2m9x ")), None).await;
    assert!(r.ok(), "typed in any case, with or without the dash: {} {}", r.status, r.text);
    assert_eq!(t.req("GET", "/api/session", None, None, None).await.json()["setupCode"], false);
}

#[tokio::test]
async fn names_are_unique_so_nobody_can_pose_as_someone() {
    let t = T::new();
    let (pat, sam, alex) = t.people().await;
    // Cards say who they're for by name: taking Alex's name would make Alex's cards Sam's.
    assert_eq!(t.post("/api/me/profile", &sam, json!({ "displayName": "alex" })).await.status, 409);
    assert_eq!(t.post("/api/me/profile", &sam, json!({ "displayName": "  " })).await.status, 400);
    assert_eq!(t.post("/api/me/profile", &sam, json!({ "displayName": "x".repeat(61) })).await.status, 400);
    assert!(t.post("/api/me/profile", &sam, json!({ "displayName": "Sam R." })).await.ok());
    assert_eq!(t.post("/api/admin/users", &pat, json!({ "username": "sam2", "displayName": "SAM R.", "password": "longenough1" })).await.status, 409);
    let alex_id = t.id_of(&alex).await;
    let r = t.req("PATCH", &format!("/api/admin/users/{alex_id}"), Some(&pat), Some(json!({ "displayName": "Pat" })), Some("http://zomello.test")).await;
    assert_eq!(r.status, 409);
}

#[tokio::test]
async fn sign_in_links_let_people_pick_their_own_password() {
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    // Added without a password: a link to send them.
    let r = t.post("/api/admin/users", &pat, json!({ "username": "kim", "displayName": "Kim" })).await.json();
    let path = r["link"]["path"].as_str().expect("a sign-in link").to_string();
    let token = path.rsplit('/').next().unwrap().to_string();
    let users = t.get("/api/admin/users", &pat).await.json();
    assert_eq!(users.as_array().unwrap().iter().find(|u| u["username"] == "kim").unwrap()["needsPassword"], true);
    let no = t.login("kim", "").await;
    assert!(!no.ok() && no.text.contains("sign-in link"), "{}", no.text);
    let info = t.req("GET", &format!("/api/account-link/{token}"), None, None, None).await.json();
    assert_eq!((info["displayName"].as_str(), info["username"].as_str(), info["new"].as_bool()), (Some("Kim"), Some("kim"), Some(true)));
    assert_eq!(t.req("POST", &format!("/api/account-link/{token}"), None, Some(json!({ "password": "short" })), None).await.status, 400);
    let kim = t.req("POST", &format!("/api/account-link/{token}"), None, Some(json!({ "password": "kims-own-pass" })), None).await;
    assert!(kim.ok() && kim.cookie.is_some(), "using the link signs in: {} {}", kim.status, kim.text);
    assert!(t.login("kim", "kims-own-pass").await.ok());
    assert_eq!(t.req("POST", &format!("/api/account-link/{token}"), None, Some(json!({ "password": "someone-else" })), None).await.status, 404, "a link works once");

    // A forgotten password: the old one works until the link is used, then every device is signed out.
    let sam_id = t.id_of(&sam).await;
    assert_eq!(t.post(&format!("/api/admin/users/{sam_id}/link"), &sam, json!({})).await.status, 403, "only admins make links");
    let first = t.post(&format!("/api/admin/users/{sam_id}/link"), &pat, json!({})).await.json()["path"].as_str().unwrap().to_string();
    let reset = t.post(&format!("/api/admin/users/{sam_id}/link"), &pat, json!({})).await.json()["path"].as_str().unwrap().to_string();
    let tok = |p: &str| p.rsplit('/').next().unwrap().to_string();
    assert_eq!(t.req("GET", &format!("/api/account-link/{}", tok(&first)), None, None, None).await.status, 404, "a new link replaces the old one");
    assert!(t.login("sam", "sam-pass-123").await.ok());
    assert!(t.req("POST", &format!("/api/account-link/{}", tok(&reset)), None, Some(json!({ "password": "sams-new-pass" })), None).await.ok());
    assert_eq!(t.get("/api/data", &sam).await.status, 401, "signed out everywhere");
    assert!(!t.login("sam", "sam-pass-123").await.ok());
    assert!(t.login("sam", "sams-new-pass").await.ok());
}

#[tokio::test]
async fn see_and_end_your_own_sessions() {
    let t = T::new();
    let (_, sam, alex) = t.people().await;
    let phone = t.login("sam", "sam-pass-123").await.cookie.unwrap();
    let list = t.get("/api/me/sessions", &sam).await.json();
    let list = list.as_array().unwrap();
    assert_eq!(list.len(), 2);
    assert_eq!(list.iter().filter(|s| s["current"] == true).count(), 1);
    assert!(list.iter().all(|s| s["id"].as_str().is_some_and(|id| id.len() == 12)), "never the secret itself");
    assert_eq!(t.get("/api/me/sessions", &alex).await.json().as_array().unwrap().len(), 1, "only your own");
    let r = t.post("/api/me/sessions/others", &sam, json!({})).await;
    assert_eq!(r.json()["signedOut"], 1);
    assert_eq!(t.get("/api/data", &phone).await.status, 401);
    assert!(t.get("/api/data", &sam).await.ok(), "this device stays signed in");
    // Changing your password signs out the others too.
    let phone = t.login("sam", "sam-pass-123").await.cookie.unwrap();
    assert!(t.post("/api/me/password", &sam, json!({ "current": "sam-pass-123", "next": "sam-pass-456" })).await.ok());
    assert_eq!(t.get("/api/data", &phone).await.status, 401);
    assert!(t.get("/api/data", &sam).await.ok());
    // Signing in again keeps the cookie going for another 60 days.
    let s = t.req("GET", "/api/session", Some(&sam), None, None).await;
    assert!(s.cookie.is_some());
}

#[tokio::test]
async fn wrong_passwords_slow_down_and_say_so() {
    let t = T::new();
    t.people().await;
    for _ in 0..5 {
        assert_eq!(t.login("alex", "wrong").await.status, 401);
    }
    let r = t.login("alex", "alex-pass-123").await;
    assert_eq!(r.status, 429, "{}", r.text);
    assert!(r.text.contains("Wait a minute"));
    // Other accounts aren't affected, and a wrong current password counts too.
    assert!(t.login("sam", "sam-pass-123").await.ok());
}

#[tokio::test]
async fn files_cant_be_borrowed_by_their_address() {
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    t.board(&pat, "b1").await;
    let up = axum::http::Request::builder()
        .method("POST")
        .uri("/api/attachment")
        .header("host", "zomello.test")
        .header("cookie", &pat)
        .header("x-name", "salaries.pdf")
        .body(Body::from("private numbers"))
        .unwrap();
    let rel = String::from_utf8(t.router.clone().oneshot(up).await.unwrap().into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
    let attach = |board: &str, card: &str, list: &str| {
        json!({ "upserts": { "boards": [{ "id": board, "title": board }], "lists": [{ "id": list, "boardId": board, "title": "L" }],
            "cards": [{ "id": card, "boardId": board, "listId": list, "title": "x", "attachments": [{ "id": "a", "name": "s.pdf", "url": rel, "stored": true }] }] } })
    };
    t.post("/api/sync", &pat, attach("b1", "b1-c", "b1-l")).await;
    t.share(&pat, "b1", "sam", &sam).await;
    assert!(t.get(&format!("/api/file/{rel}"), &sam).await.ok());
    // Sam can copy it to their own board while they can see it…
    let r = t.post("/api/sync", &sam, attach("sams", "sams-c", "sams-l")).await.json();
    assert_eq!(r["rejected"], json!([]));
    // …but once off the board, a card that names the file doesn't get it back.
    t.post("/api/sync", &sam, json!({ "deletes": { "cards": ["sams-c"] } })).await;
    let sam_id = t.id_of(&sam).await;
    assert!(t.req("DELETE", &format!("/api/boards/b1/members/{sam_id}"), Some(&pat), None, Some("http://zomello.test")).await.ok());
    assert!(!t.get(&format!("/api/file/{rel}"), &sam).await.ok());
    let r = t.post("/api/sync", &sam, attach("sams2", "sams2-c", "sams2-l")).await.json();
    assert_eq!(r["rejected"].as_array().map(Vec::len), Some(1), "{r}");
    let desc = json!({ "upserts": { "cards": [{ "id": "sams-d", "boardId": "sams", "listId": "sams-l", "title": "x", "description": format!("see {rel} here") }] } });
    assert_eq!(t.post("/api/sync", &sam, desc).await.json()["rejected"].as_array().map(Vec::len), Some(1), "anywhere on the card");
    assert!(!t.get(&format!("/api/file/{rel}"), &sam).await.ok());
    // A path with nothing behind it (from an old backup or another server) is fine.
    let r = t.post("/api/sync", &sam, json!({ "upserts": { "cards": [{ "id": "sams-e", "boardId": "sams", "listId": "sams-l", "title": "x", "coverImage": "attachments/123abc/gone.png" }] } })).await;
    assert_eq!(r.json()["rejected"], json!([]));
}

#[tokio::test]
async fn big_files_are_refused_and_leave_nothing_behind() {
    let t = T::new();
    let (pat, _, _) = t.people().await;
    let up = |len: usize, with_length: bool| {
        let mut b = axum::http::Request::builder().method("POST").uri("/api/attachment").header("host", "zomello.test").header("cookie", &pat).header("x-name", "big.bin");
        if with_length {
            b = b.header("content-length", len);
        }
        // Without a length the server only finds out while it reads (as with a streamed upload).
        let body = if with_length { Body::from(vec![7u8; len]) } else { Body::from_stream(futures_util::stream::iter((0..len / 65536 + 1).map(|_| Ok::<_, std::io::Error>(bytes::Bytes::from(vec![7u8; 65536]))))) };
        t.router.clone().oneshot(b.body(body).unwrap())
    };
    let ok = up(500_000, true).await.unwrap();
    assert!(ok.status().is_success());
    for with_length in [true, false] {
        let r = up(2 * 1024 * 1024, with_length).await.unwrap();
        assert_eq!(r.status(), 413);
        let text = String::from_utf8(r.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
        assert!(text.contains("1 MB at most"), "{text}");
    }
    let dir = t._dir.0.join("attachments");
    assert_eq!(std::fs::read_dir(dir).unwrap().count(), 1, "only the file that fit is kept");
    // Downloads come back whole.
    let rel = String::from_utf8(up(300_000, true).await.unwrap().into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
    let r = t.router.clone().oneshot(axum::http::Request::builder().uri(format!("/api/file/{rel}")).header("cookie", &pat).body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(r.headers()["content-length"], "300000");
    assert_eq!(r.into_body().collect().await.unwrap().to_bytes().len(), 300_000);
}

#[tokio::test]
async fn calendar_feeds_cant_reach_the_servers_own_network() {
    let t = T::new();
    let (pat, _, _) = t.people().await;
    // Something only this machine should see (like a router's page, or another service in the same cloud).
    let inside = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = inside.local_addr().unwrap().port();
    let board = json!({ "upserts": { "boards": [{ "id": "c", "title": "C", "calendarFeeds": [
        { "id": "f1", "url": format!("http://127.0.0.1:{port}/admin") }, { "id": "f2", "url": "http://169.254.169.254/latest/meta-data/" }, { "id": "f3", "url": format!("http://localhost:{port}/") }
    ] }] } });
    t.post("/api/sync", &pat, board).await;
    for f in ["f1", "f2", "f3"] {
        let r = t.get(&format!("/api/calendar/c/{f}"), &pat).await;
        assert_eq!(r.status, 502, "{f}: {}", r.text);
        assert!(r.text.contains("private network"), "{f}: {}", r.text);
    }
    drop(inside);
}


/// A stand-in for ZomBeatz Media's push relay: keeps what it's sent, and says "gone" for tokens that start so.
async fn fake_relay() -> (String, std::sync::Arc<std::sync::Mutex<Vec<Value>>>) {
    use axum::routing::post;
    let got = std::sync::Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
    let keep = got.clone();
    let app = Router::new().route(
        "/v1/send",
        post(move |Json(v): Json<Value>| {
            let keep = keep.clone();
            async move {
                let ms = v["messages"].as_array().cloned().unwrap_or_default();
                let results: Vec<Value> = ms.iter().map(|m| if m["token"].as_str().unwrap_or("").starts_with("gone") { json!({ "gone": true }) } else { json!({ "ok": true }) }).collect();
                keep.lock().unwrap().extend(ms);
                Json(json!({ "results": results }))
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("http://{addr}"), got)
}

/// Open a phone's message with its key.
fn open_for_phone(key: &[u8], z: &str) -> Value {
    use ring::aead;
    let sealed = crate::net::unb64(z).unwrap();
    let (nonce, data) = sealed.split_at(12);
    let k = aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM, key).unwrap());
    let mut data = data.to_vec();
    let plain = k.open_in_place(aead::Nonce::try_assume_unique_for_key(nonce).unwrap(), aead::Aad::empty(), &mut data).unwrap();
    serde_json::from_slice(plain).unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn phones_get_notifications_through_the_relay() {
    let (relay, got) = fake_relay().await;
    // Only this test signs up phones, so the relay setting doesn't touch the others.
    std::env::set_var("ZOMELLO_PUSH_RELAY", &relay);
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    t.board(&pat, "b").await;
    t.share(&pat, "b", "sam", &sam).await;
    assert!(t.post("/api/boards/b/options", &pat, json!({ "chat": true })).await.ok());
    for who in [&pat, &sam] {
        assert!(t.post("/api/me/agree", who, json!({})).await.ok());
    }
    let sam_id = t.id_of(&sam).await;
    let key = [9u8; 32];
    let lines = json!({ "chat-mention": "{from} ti ha menzionato in “{board}”", "chat": "{author} nella chat di “{board}”", "news": "Novità" });
    let phone = |token: &str| json!({ "id": "sam-phone-1", "kind": "fcm", "token": token, "secret": crate::net::b64(&key), "tz": 0, "lines": lines });
    let wait_for = |n: usize| {
        let got = got.clone();
        async move {
            for _ in 0..60 {
                if got.lock().unwrap().len() >= n {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
            got.lock().unwrap().clone()
        }
    };

    // Signing up: checked, then known for this session.
    assert_eq!(t.post("/api/me/push", &sam, json!({ "id": "x", "kind": "fcm", "token": "t", "secret": "" })).await.status, 400);
    assert_eq!(t.post("/api/me/push", &sam, json!({ "id": "sam-web-1", "kind": "web", "token": "https://evil.example/push", "secret": {} })).await.status, 400);
    assert!(t.post("/api/me/push", &sam, phone("fcm-token-sam:abcdefghijklmnop")).await.ok());
    let s = t.get("/api/me/push", &sam).await.json();
    assert_eq!((s["on"].as_str(), s["phones"].as_bool()), (Some("fcm"), Some(true)));
    assert_eq!(s["browserKey"].as_str().map(|k| crate::net::unb64(k).unwrap().len()), Some(65));

    // A mention: pushed once, in Sam's words, locked with the phone's key.
    t.post("/api/boards/b/chat", &pat, json!({ "text": format!("ciao @[user:{sam_id}]") })).await;
    let msgs = wait_for(1).await;
    assert_eq!(msgs.len(), 1);
    assert_eq!((msgs[0]["to"].as_str(), msgs[0]["d"].as_str(), msgs[0]["alert"].as_str()), (Some("fcm"), Some("sam-phone-1"), Some("Novità")));
    let m = open_for_phone(&key, msgs[0]["z"].as_str().unwrap());
    assert_eq!(m["t"], "Pat ti ha menzionato in “Board b”");
    assert_eq!(m["b"], "ciao @Sam");
    assert!(m["l"].as_str().unwrap().starts_with("inbox:"));
    // A plain message isn't pushed with What's for you, but is with Everything.
    t.post("/api/boards/b/chat", &pat, json!({ "text": "hello" })).await;
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert_eq!(got.lock().unwrap().len(), 1);
    t.post("/api/sync", &sam, json!({ "user": { "settings": { "notify": { "level": "all" } } } })).await;
    t.post("/api/boards/b/chat", &pat, json!({ "text": "hello" })).await;
    let msgs = wait_for(2).await;
    let m = open_for_phone(&key, msgs[1]["z"].as_str().unwrap());
    assert_eq!((m["t"].as_str(), m["b"].as_str(), m["l"].as_str()), (Some("Pat nella chat di “Board b”"), Some("hello"), Some("chat:b")));
    // Quiet hours (Advanced) hold it.
    let hhmm = |m: i64| format!("{:02}:{:02}", m.rem_euclid(1440) / 60, m.rem_euclid(60));
    let minute = crate::now() / 60 % 1440;
    let quiet = json!({ "mode": "advanced", "level": "all", "quiet": { "on": true, "from": hhmm(minute - 60), "to": hhmm(minute + 60) } });
    t.post("/api/sync", &sam, json!({ "user": { "settings": { "notify": quiet } } })).await;
    t.post("/api/boards/b/chat", &pat, json!({ "text": "shh" })).await;
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert_eq!(got.lock().unwrap().len(), 2);
    // A test notification always comes.
    assert!(t.post("/api/me/push/test", &sam, json!({})).await.ok());
    let msgs = wait_for(3).await;
    assert_eq!(open_for_phone(&key, msgs[2]["z"].as_str().unwrap())["t"], "Novità");

    // A token the relay says is gone is forgotten.
    assert!(t.post("/api/me/push", &sam, phone("gone-token-sam:abcdefghijkl")).await.ok());
    assert!(t.post("/api/me/push/test", &sam, json!({})).await.ok());
    wait_for(4).await;
    for _ in 0..40 {
        if t.get("/api/me/push", &sam).await.json()["on"].is_null() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert!(t.get("/api/me/push", &sam).await.json()["on"].is_null());
    // Signing out forgets the device.
    assert!(t.post("/api/me/push", &sam, phone("fcm-token-sam:abcdefghijklmnop")).await.ok());
    assert_eq!(t.get("/api/admin/push", &pat).await.json()["phones"], 1);
    t.post("/api/logout", &sam, json!({})).await;
    assert_eq!(t.get("/api/admin/push", &pat).await.json()["phones"], 0);
    // Without the relay (turned off in Admin), phones can't sign up.
    let sam = t.login("sam", "sam-pass-123").await.cookie.unwrap();
    assert!(t.post("/api/admin/push", &pat, json!({ "relay": false })).await.ok());
    assert_eq!(t.get("/api/me/push", &sam).await.json()["phones"], false);
    assert_eq!(t.post("/api/me/push", &sam, phone("fcm-token-sam:abcdefghijklmnop")).await.status, 409);
    assert_eq!(t.get("/api/admin/push", &sam).await.status, 403);
}

#[tokio::test]
async fn a_cards_bucket_is_on_its_board() {
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    t.board(&pat, "a").await;
    t.board(&pat, "b").await;
    t.board(&sam, "s").await;
    let (t, pat) = (&t, pat.as_str());
    let save = |card: Value| async move { t.post("/api/sync", pat, json!({ "client": "t", "upserts": { "cards": [card] } })).await.json() };
    let card = |id: &str, board: &str, list: &str| json!({ "id": id, "boardId": board, "listId": list, "title": "Paint fence", "attachments": [] });
    let list_of = |id: &'static str| async move { t.get("/api/data", pat).await.json()["cards"][id]["listId"].as_str().map(str::to_string) };

    // A card on board a in board b's bucket: not saved, and the app is told.
    let r = save(card("a-c", "a", "b-l")).await;
    assert_eq!(r["rejected"][0]["reason"], "its bucket isn't on its board");
    assert_eq!(list_of("a-c").await.as_deref(), Some("a-l"));
    // Nor a new one, nor one in a bucket that doesn't exist, nor one in someone else's bucket.
    assert_eq!(save(card("a-new", "a", "b-l")).await["rejected"].as_array().map(Vec::len), Some(1));
    assert_eq!(save(card("a-new", "a", "nowhere")).await["rejected"].as_array().map(Vec::len), Some(1));
    assert_eq!(save(card("a-new", "a", "s-l")).await["rejected"].as_array().map(Vec::len), Some(1));
    assert_eq!(list_of("a-new").await, None);
    // Moving it to board b with board b's bucket is fine, and so is a new board with its bucket and cards at once.
    assert_eq!(save(card("a-c", "b", "b-l")).await["rejected"].as_array().map(Vec::len), Some(0));
    assert_eq!(list_of("a-c").await.as_deref(), Some("b-l"));
    let r = t
        .post("/api/sync", pat, json!({ "client": "t", "upserts": {
            "boards": [{ "id": "n", "title": "New" }],
            "lists": [{ "id": "n-l", "boardId": "n", "title": "To do" }],
            "cards": [card("n-c", "n", "n-l")]
        }}))
        .await
        .json();
    assert_eq!(r["rejected"].as_array().map(Vec::len), Some(0));
    assert_eq!(list_of("n-c").await.as_deref(), Some("n-l"));
}

#[tokio::test]
async fn the_database_gives_room_back_in_steps() {
    let t = T::new();
    let pragma = |p: &str| t.app.db.lock().unwrap().query_row(&format!("PRAGMA {p}"), [], |r| r.get::<_, i64>(0)).unwrap();
    let fill_and_empty = || {
        let db = t.app.db.lock().unwrap();
        db.execute_batch("CREATE TABLE IF NOT EXISTS filler (x TEXT)").unwrap();
        for _ in 0..1500 {
            db.execute("INSERT INTO filler VALUES (?)", ["x".repeat(2000)]).unwrap();
        }
        db.execute("DELETE FROM filler", []).unwrap();
    };
    // A new database does it step by step.
    assert_eq!(pragma("auto_vacuum"), 2);
    // One from before 0.7.1 doesn't, until the first time it gives room back.
    t.app.db.lock().unwrap().execute_batch("PRAGMA auto_vacuum = NONE; VACUUM;").unwrap();
    assert_eq!(pragma("auto_vacuum"), 0);
    fill_and_empty();
    assert!(pragma("freelist_count") > 500);
    storage::compact(&t.app);
    assert_eq!(pragma("auto_vacuum"), 2);
    assert_eq!(pragma("freelist_count"), 0);
    // From then on, in steps.
    fill_and_empty();
    let before = pragma("page_count");
    storage::compact(&t.app);
    assert_eq!(pragma("freelist_count"), 0);
    assert!(pragma("page_count") < before);
}

/// How long the daily storage check and a calendar feed hold the server up, with a lot of data.
/// `cargo test --release -- --ignored big_jobs --nocapture`
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn big_jobs_dont_hold_up_the_server() {
    use rusqlite::params;
    use std::time::{Duration, Instant};
    let t = Arc::new(T::new());
    let (pat, _, _) = t.people().await;
    let pat_id = t.get("/api/session", &pat).await.json()["user"]["id"].as_str().unwrap().to_string();
    let words = "Paint the fence, call the plumber about the leak under the sink, and pick up paint samples. ".repeat(5);
    {
        let mut db = t.app.db.lock().unwrap();
        let tx = db.transaction().unwrap();
        for b in 0..300 {
            let board = format!("big{b}");
            tx.execute("INSERT INTO boards (id, owner_id, data, updated) VALUES (?, ?, ?, 0)", params![board, pat_id, json!({ "id": board, "title": format!("Board {b}") }).to_string()]).unwrap();
            tx.execute("INSERT INTO members (board_id, user_id, role, added) VALUES (?, ?, 'owner', 0)", params![board, pat_id]).unwrap();
            for l in 0..4 {
                tx.execute("INSERT INTO lists (id, board_id, data, updated) VALUES (?, ?, ?, 0)", params![format!("{board}-l{l}"), board, json!({ "id": format!("{board}-l{l}"), "boardId": board, "title": "To do" }).to_string()]).unwrap();
            }
            for c in 0..333 {
                let files = if c % 10 == 0 { json!([{ "name": "photo.jpg", "url": format!("/api/files/attachments/{:08x}{:04x}/photo.jpg", b, c) }]) } else { json!([]) };
                let card = json!({ "id": format!("{board}-c{c}"), "boardId": board, "listId": format!("{board}-l{}", c % 4), "title": format!("Card {c}"), "description": words, "dueDate": format!("2026-{:02}-{:02}", 1 + c % 12, 1 + c % 28), "attachments": files });
                tx.execute("INSERT INTO cards (id, board_id, data, updated) VALUES (?, ?, ?, 0)", params![format!("{board}-c{c}"), board, card.to_string()]).unwrap();
            }
            for m in 0..167 {
                tx.execute("INSERT INTO messages (board_id, user_id, author, text, created) VALUES (?, ?, 'Pat', ?, 0)", params![board, pat_id, format!("Message {m}: see you at three, bring the keys")]).unwrap();
            }
        }
        tx.commit().unwrap();
    }
    let size = std::fs::metadata(t.app.config.data_dir.join("zomello.db")).map(|m| m.len()).unwrap_or(0);
    println!("database: {} MB", size >> 20);

    // A simple request, over and over, while `job` runs: how long does it wait at most?
    async fn longest_wait<F: std::future::Future<Output = ()> + Send + 'static>(t: &Arc<T>, cookie: &str, job: F) -> (Duration, Duration) {
        let done = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (t2, cookie2, done2) = (t.clone(), cookie.to_string(), done.clone());
        let probe = tokio::spawn(async move {
            let mut worst = Duration::ZERO;
            while !done2.load(std::sync::atomic::Ordering::Relaxed) {
                let s = Instant::now();
                assert!(t2.get("/api/session", &cookie2).await.ok());
                worst = worst.max(s.elapsed());
                tokio::time::sleep(Duration::from_millis(2)).await;
            }
            worst
        });
        tokio::time::sleep(Duration::from_millis(20)).await;
        let s = Instant::now();
        job.await;
        let took = s.elapsed();
        done.store(true, std::sync::atomic::Ordering::Relaxed);
        (took, probe.await.unwrap())
    }

    let app = t.app.clone();
    let (took, worst) = longest_wait(&t, &pat, async move { storage::daily(&app).await }).await;
    println!("daily storage check: {took:?}; a simple request waited up to {worst:?}");
    let app = t.app.clone();
    let (took, worst) = longest_wait(&t, &pat, async move {
        storage::sweep(&app, storage::Sweep::Look).await;
    })
    .await;
    println!("Admin > Storage: {took:?}; a simple request waited up to {worst:?}");
    let path = t.post("/api/me/calendar-link", &pat, json!({})).await.json()["path"].as_str().unwrap().to_string();
    let t3 = t.clone();
    let (took, worst) = longest_wait(&t, &pat, async move {
        let r = t3.req("GET", &path, None, None, None).await;
        assert_eq!(r.status, 200);
        println!("calendar feed: {} KB", r.text.len() >> 10);
    })
    .await;
    println!("calendar feed: {took:?}; a simple request waited up to {worst:?}");

    // Half the boards deleted: the daily check also gives the room back to the disk.
    t.app.db.lock().unwrap().execute("DELETE FROM boards WHERE CAST(substr(id, 4) AS INTEGER) % 2 = 0", []).unwrap();
    let app = t.app.clone();
    let (took, worst) = longest_wait(&t, &pat, async move { storage::daily(&app).await }).await;
    let after = std::fs::metadata(t.app.config.data_dir.join("zomello.db")).map(|m| m.len()).unwrap_or(0);
    println!("daily check after deleting half: {took:?}; a simple request waited up to {worst:?}; database {} MB", after >> 20);
}

#[tokio::test]
async fn card_makers_hear_about_comments_and_changes() {
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    t.board(&pat, "b1").await;
    t.post("/api/boards/b1/invite", &pat, json!({ "username": "sam", "role": "member" })).await;
    let id = t.get("/api/invites", &sam).await.json()[0]["id"].as_str().unwrap().to_string();
    assert!(t.post(&format!("/api/invites/{id}/accept"), &sam, json!({})).await.ok());
    let card = |comments: Value, list: &str| {
        json!({ "client": "t", "upserts": { "cards": [{ "id": "sams", "boardId": "b1", "listId": list, "title": "Order paper",
            "attachments": [], "assignees": [], "progress": "notStarted", "comments": comments }] } })
    };
    t.post("/api/sync", &sam, card(json!([]), "b1-l")).await;
    let s = t.get("/api/social", &sam).await.json();
    assert!(s["watching"].as_array().unwrap().iter().any(|c| c == "sams"), "whoever makes a card follows it");
    t.post("/api/sync", &pat, card(json!([{ "id": "n1", "text": "Which size?" }]), "b1-l")).await;
    let inbox = t.get("/api/social", &sam).await.json()["inbox"].clone();
    assert!(inbox.as_array().unwrap().iter().any(|i| i["kind"] == "comment" && i["cardId"] == "sams"), "{inbox}");
    // Their own changes aren't news to them.
    t.post("/api/sync", &sam, card(json!([{ "id": "n1", "text": "Which size?" }, { "id": "n2", "text": "A4" }]), "b1-l")).await;
    assert_eq!(t.get("/api/social", &sam).await.json()["inbox"].as_array().unwrap().len(), inbox.as_array().unwrap().len());
    // Unfollowing stops it.
    t.post("/api/cards/sams/watch", &sam, json!({})).await;
    t.post("/api/sync", &pat, card(json!([{ "id": "n1", "text": "Which size?" }, { "id": "n2", "text": "A4" }, { "id": "n3", "text": "OK" }]), "b1-l")).await;
    assert_eq!(t.get("/api/social", &sam).await.json()["inbox"].as_array().unwrap().len(), inbox.as_array().unwrap().len());
}

#[tokio::test]
async fn public_links_show_a_board_read_only() {
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    t.board(&pat, "b1").await;
    t.post("/api/sync", &pat, json!({ "client": "t", "upserts": { "cards": [{ "id": "b1-c", "boardId": "b1", "listId": "b1-l", "title": "Paint fence",
        "attachments": [{ "id": "f", "name": "secret.pdf" }], "assignees": ["Pat"], "comments": [{ "id": "n", "text": "private" }],
        "checklist": [{ "id": "i", "text": "Buy paint", "done": true }] }] } })).await;
    assert!(!t.post("/api/boards/b1/public", &sam, json!({ "on": true })).await.ok(), "only the owner makes a link");
    // The board's message is for the people on it, not for the link.
    let mut b = t.get("/api/data", &pat).await.json()["boards"]["b1"].clone();
    b["notice"] = json!({ "text": "Door code is 4411", "at": 1 });
    t.post("/api/sync", &pat, json!({ "client": "t", "upserts": { "boards": [b] } })).await;
    assert_eq!(t.get("/api/data", &pat).await.json()["boards"]["b1"]["notice"]["text"], "Door code is 4411");
    let token = t.post("/api/boards/b1/public", &pat, json!({ "on": true })).await.json()["public"].as_str().unwrap().to_string();
    assert_eq!(t.get("/api/boards/b1/sharing", &pat).await.json()["public"], token.as_str());

    let r = t.req("GET", &format!("/api/public/{token}"), None, None, None).await;
    assert!(r.ok(), "{} {}", r.status, r.text);
    let v = r.json();
    assert_eq!(v["board"]["title"], "Board b1");
    assert_eq!(v["cards"][0]["title"], "Paint fence");
    assert_eq!(v["cards"][0]["checklist"][0], json!({ "text": "Buy paint", "done": true }));
    for private in ["secret.pdf", "private", "4411", "notice", "\"Pat\"", "assignees", "ownerId"] {
        assert!(!r.text.contains(private), "{private} leaked: {}", r.text);
    }

    t.post("/api/boards/b1/public", &pat, json!({ "on": false })).await;
    assert_eq!(t.req("GET", &format!("/api/public/{token}"), None, None, None).await.status, 404, "turned off, the link stops");
    let again = t.post("/api/boards/b1/public", &pat, json!({ "on": true })).await.json()["public"].as_str().unwrap().to_string();
    assert_ne!(again, token, "turning it on again makes a new link");
    assert_eq!(t.req("GET", "/api/public/not-a-token", None, None, None).await.status, 404);
}

#[tokio::test]
async fn forms_take_json_from_other_apps() {
    let t = T::new();
    let (pat, _, _) = t.people().await;
    t.board(&pat, "e").await;
    let f = t
        .post("/api/boards/e/form", &pat, json!({ "listId": "e-l", "title": "Feedback", "name": "optional",
            "questions": [{ "id": "kind", "label": "Feedback type", "type": "choice", "options": ["Bug", "Feature", "Question", "Other"], "required": true },
                          { "id": "tags", "label": "Areas", "type": "checks", "options": ["Login", "Board"] }] }))
        .await
        .json();
    let path = f["path"].as_str().unwrap().to_string();
    let other = Some("https://contoso.sharepoint.com");

    let info = t.req("GET", &format!("{path}/info"), None, None, other).await;
    let i = info.json();
    assert_eq!((i["title"].as_str(), i["name"].as_str(), i["details"].as_bool()), (Some("Feedback"), Some("optional"), Some(true)));
    assert_eq!(i["questions"][0]["options"], json!(["Bug", "Feature", "Question", "Other"]));
    assert!(i.get("listId").is_none() && i.get("defaults").is_none(), "nothing the page doesn't show");

    // Another site's page may ask first, then send.
    let pre = t.router.clone().oneshot(axum::http::Request::builder().method("OPTIONS").uri(format!("{path}/json")).header("origin", "https://contoso.sharepoint.com").header("access-control-request-method", "POST").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(pre.status(), 204);
    assert_eq!(pre.headers()["access-control-allow-origin"], "*");
    assert!(pre.headers()["access-control-allow-headers"].to_str().unwrap().contains("content-type"));

    let json_path = format!("{path}/json");
    let send = |body: Value| t.req("POST", &json_path, None, Some(body), other);
    let r = send(json!({ "name": "Kim", "what": "Login is slow", "details": "Takes a minute", "answers": { "kind": "bug", "tags": ["Login", 1] }, "source": "echelon" })).await;
    assert!(r.ok(), "{}", r.text);
    let id = r.json()["card"].as_str().unwrap().to_string();
    let card = t.card(&pat, &id).await;
    assert_eq!(card["title"], "Login is slow");
    let d = card["description"].as_str().unwrap();
    assert!(d.contains("Feedback type: Bug") && d.contains("Areas: Login, Board") && d.contains("Takes a minute") && d.contains("Kim"), "{d}");

    let r = send(json!({ "what": "Hi", "answers": { "kind": "Praise" } })).await;
    assert_eq!(r.status, 400);
    assert!(r.json()["error"].as_str().unwrap().contains("Bug, Feature"), "{}", r.text);
    assert_eq!(send(json!({ "what": "No type" })).await.status, 400, "required questions still count");
    assert_eq!(send(json!({ "details": "no title" })).await.json()["ok"], false);
    let robot = send(json!({ "what": "Buy now", "website": "spam", "answers": { "kind": "Bug" } })).await.json();
    assert_eq!((robot["ok"].as_bool(), robot["card"].is_null()), (Some(true), true));
    let bad = t.req("POST", "/form/nope/json", None, Some(json!({ "what": "x" })), other).await;
    assert_eq!((bad.status, bad.json()["ok"].as_bool()), (404, Some(false)));
    assert_eq!(t.req("GET", "/form/nope/info", None, None, other).await.status, 404);
    // The plain form still can't be sent from another site.
    assert_eq!(t.req("POST", &path, None, Some(json!({})), other).await.status, 403);

    // The same hourly limit as the page.
    for n in 1..30 {
        assert!(send(json!({ "what": format!("Item {n}"), "answers": { "kind": 0 } })).await.ok());
    }
    assert_eq!(send(json!({ "what": "One more", "answers": { "kind": 0 } })).await.status, 429);
}

#[tokio::test]
async fn forms_take_one_picture_as_json() {
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    t.board(&pat, "p").await;
    let set = |files: bool| t.post("/api/boards/p/form", &pat, json!({ "listId": "p-l", "title": "Feedback", "name": "optional", "files": files }));
    let path = set(false).await.json()["path"].as_str().unwrap().to_string();
    let other = Some("https://games.example");
    let (json_path, info_path) = (format!("{path}/json"), format!("{path}/info"));
    let send = |body: Value| t.req("POST", &json_path, None, Some(body), other);
    let png = |extra: usize| [b"\x89PNG\r\n\x1a\n".to_vec(), vec![7; extra]].concat();
    let data = |b: &[u8]| format!("data:image/png;base64,{}", crate::net::b64(b));

    // Off: the info says so, words still arrive, and a picture is turned down without making a card.
    assert_eq!(t.req("GET", &info_path, None, None, other).await.json()["picture"], false);
    assert!(send(json!({ "what": "Only words" })).await.ok());
    let r = send(json!({ "what": "Look", "picture": data(&png(9)) })).await;
    assert_eq!((r.status, r.json()["ok"].as_bool()), (400, Some(false)), "{}", r.text);
    assert!(r.json()["error"].as_str().unwrap().contains("doesn't take pictures"));

    // On: one picture lands on the card as a file, with our own name for it, and only the board's people can open it.
    assert_eq!(set(true).await.json()["path"], path.as_str(), "the link stays the same");
    let i = t.req("GET", &info_path, None, None, other).await.json();
    assert_eq!((i["picture"].as_bool(), i["pictureMb"].as_u64()), (Some(true), Some(1))); // this server takes files up to 1 MB
    let shot = png(150_000);
    let r = send(json!({ "name": "Kim", "what": "The octopus is stuck", "details": "See the picture", "picture": data(&shot) })).await;
    assert!(r.ok(), "{}", r.text);
    let card = t.card(&pat, r.json()["card"].as_str().unwrap()).await;
    let a = card["attachments"].as_array().unwrap();
    assert_eq!((a.len(), a[0]["name"].as_str(), a[0]["size"].as_u64()), (1, Some("picture.png"), Some(shot.len() as u64)));
    let file = a[0]["url"].as_str().unwrap();
    assert!(t.get(&format!("/api/file/{file}"), &pat).await.ok());
    assert!(!t.get(&format!("/api/file/{file}"), &sam).await.ok(), "not on the board");
    // Without the data: address, null, and none at all are all fine.
    let r = send(json!({ "what": "Bare", "picture": crate::net::b64(b"\xff\xd8\xff\xe0 a photo") })).await.json();
    assert_eq!(t.card(&pat, r["card"].as_str().unwrap()).await["attachments"][0]["name"], "picture.jpg");
    for body in [json!({ "what": "None" }), json!({ "what": "Null", "picture": null })] {
        let r = send(body).await.json();
        assert_eq!(t.card(&pat, r["card"].as_str().unwrap()).await["attachments"], json!([]));
    }

    // Not a picture (whatever it says it is), not base64, more than one, too big, or too many words: no card.
    let cards = || async { t.get("/api/data", &pat).await.json()["cards"].as_object().unwrap().len() };
    let before = cards().await;
    for (p, status) in [
        (json!(data(b"<svg onload=alert(1)>")), 400),
        (json!(data(b"<!doctype html>")), 400),
        (json!("data:image/png;base64,***"), 400),
        (json!("data:image/png,plain"), 400),
        (json!(""), 400),
        (json!([data(&png(9)), data(&png(9))]), 400),
        (json!(data(&png(2 * 1024 * 1024))), 413),
        (json!(data(&png(5 * 1024 * 1024))), 413),
    ] {
        assert_eq!(send(json!({ "what": "Bad", "picture": p })).await.status, status, "{}", p.to_string().chars().take(60).collect::<String>());
    }
    assert_eq!(send(json!({ "what": "Long", "details": "x".repeat(70_000), "picture": data(&png(9)) })).await.status, 413);
    assert_eq!(cards().await, before);
}

impl T {
    /// An /api/v1 request with an access key (and maybe a sign-in cookie or a website, to see they don't help).
    async fn key_req(&self, method: &str, path: &str, key: &str, body: Option<Value>, origin: Option<&str>, cookie: Option<&str>) -> Res {
        let mut b = axum::http::Request::builder().method(method).uri(path).header("host", "zomello.test");
        if !key.is_empty() {
            b = b.header("authorization", format!("Bearer {key}"));
        }
        if let Some(o) = origin {
            b = b.header("origin", o);
        }
        if let Some(c) = cookie {
            b = b.header("cookie", c);
        }
        let req = match body {
            Some(v) => b.header("content-type", "application/json").body(Body::from(v.to_string())).unwrap(),
            None => b.body(Body::empty()).unwrap(),
        };
        let res = self.router.clone().oneshot(req).await.unwrap();
        let status = res.status().as_u16();
        let text = String::from_utf8_lossy(&res.into_body().collect().await.unwrap().to_bytes()).to_string();
        Res { status, cookie: None, text }
    }
}

#[tokio::test]
async fn access_keys_reach_only_what_they_were_given() {
    let t = T::new();
    let (pat, sam, _) = t.people().await;
    t.board(&pat, "b").await;
    t.board(&pat, "other").await;
    t.board(&sam, "s").await;
    t.share(&sam, "s", "pat", &pat).await;
    // A second bucket on b, with a card the feedback key mustn't reach.
    t.post("/api/sync", &pat, json!({ "upserts": { "lists": [{ "id": "b-2", "boardId": "b", "title": "Private", "order": 1 }],
        "cards": [{ "id": "b-secret", "boardId": "b", "listId": "b-2", "title": "Secret", "attachments": [] }] } })).await;
    macro_rules! make { ($who:expr, $body:expr) => { t.post("/api/keys", $who, $body) }; }

    // Only admins make keys, unless the admin lets everyone; and it takes your password.
    let grants = json!([{ "board": "b", "buckets": ["b-l"], "permissions": ["cards.create"] }]);
    assert_eq!(make!(&sam, json!({ "name": "x", "password": "sam-pass-123", "grants": [{ "board": "s", "permissions": ["cards.read"] }] })).await.status, 403);
    assert_eq!(make!(&pat, json!({ "name": "Feedback", "password": "wrong", "grants": grants })).await.status, 403);
    assert_eq!(make!(&pat, json!({ "name": "x", "password": "secret-pass-1", "grants": [{ "board": "nope", "permissions": ["cards.read"] }] })).await.status, 400, "only boards you're on");
    assert_eq!(make!(&pat, json!({ "name": "x", "password": "secret-pass-1", "grants": [{ "board": "b", "permissions": ["everything"] }] })).await.status, 400);
    assert_eq!(make!(&pat, json!({ "name": "x", "password": "secret-pass-1", "grants": [{ "board": "b", "buckets": ["s-l"], "permissions": ["cards.read"] }] })).await.status, 400, "a bucket from another board");
    let fb = make!(&pat, json!({ "name": "Feedback", "password": "secret-pass-1", "grants": grants, "origins": ["https://contoso.sharepoint.com"] })).await.json();
    let fb_key = fb["secret"].as_str().unwrap().to_string();
    let fb_id = fb["key"]["id"].as_str().unwrap().to_string();
    assert!(fb_key.starts_with("zmk_") && !t.get("/api/keys", &pat).await.text.contains(&fb_key), "the secret is shown once");

    // A feedback key adds cards to its bucket, and sees nothing.
    macro_rules! k { ($m:expr, $p:expr, $b:expr) => { t.key_req($m, &$p, &fb_key, $b, None, None) }; }
    let me = k!("GET", "/api/v1", None).await.json();
    assert_eq!(me["boards"].as_array().unwrap().len(), 1);
    assert_eq!(me["boards"][0]["buckets"], json!([{ "id": "b-l", "title": "To do" }]));
    let r = k!("POST", "/api/v1/boards/b/cards", Some(json!({ "title": "Login is slow", "description": "From Echelon", "priority": "high" }))).await;
    assert_eq!(r.status, 201, "{}", r.text);
    let new_id = r.json()["card"]["id"].as_str().unwrap().to_string();
    assert!(r.json()["card"].get("title").is_none(), "no cards.read, so the answer shows only the id");
    let saved = t.card(&pat, &new_id).await;
    assert_eq!((saved["title"].as_str(), saved["priority"].as_str(), saved["listId"].as_str()), (Some("Login is slow"), Some("high"), Some("b-l")));
    assert_eq!(saved["activity"][0]["by"], "Pat (Feedback)");
    assert_eq!(k!("POST", "/api/v1/boards/b/cards", Some(json!({ "title": "x", "bucket": "b-2" }))).await.status, 400, "not its bucket");
    assert_eq!(k!("POST", "/api/v1/boards/b/cards", Some(json!({ "title": "x", "assignees": ["Pat"] }))).await.status, 403, "assigning needs cards.assign");
    assert_eq!(k!("GET", "/api/v1/boards/b/cards", None).await.status, 403);
    assert_eq!(k!("GET", "/api/v1/boards/b", None).await.status, 403);
    assert_eq!(k!("GET", "/api/v1/cards/b-c", None).await.status, 403);
    assert_eq!(k!("GET", "/api/v1/cards/b-secret", None).await.status, 404, "outside its buckets, as if it weren't there");
    assert_eq!(k!("PATCH", "/api/v1/cards/b-c", Some(json!({ "title": "Hacked" }))).await.status, 403);
    assert_eq!(k!("DELETE", "/api/v1/cards/b-c", None).await.status, 403);
    assert_eq!(k!("POST", "/api/v1/boards/other/cards", Some(json!({ "title": "x" }))).await.status, 404);
    assert_eq!(t.card(&pat, "b-c").await["title"], "Paint fence");

    // Websites: only the ones it was made for. Sign-in cookies don't count here, and keys don't count elsewhere.
    macro_rules! from { ($o:expr) => { t.key_req("GET", "/api/v1", &fb_key, None, Some($o), None) }; }
    assert_eq!(from!("https://evil.example").await.status, 403);
    assert!(from!("https://contoso.sharepoint.com").await.ok());
    assert_eq!(t.key_req("GET", "/api/v1", "", None, None, Some(&pat)).await.status, 401);
    assert_eq!(t.key_req("GET", "/api/data", &fb_key, None, None, None).await.status, 401);
    assert_eq!(t.key_req("GET", "/api/v1", "zmk_0000", None, None, None).await.status, 401);

    // A helper key: reads and works on two boards, but can't delete.
    let helper = make!(&pat, json!({ "name": "Claude", "password": "secret-pass-1", "grants": [
        { "board": "b", "permissions": ["board.read", "cards.read", "comments.read", "cards.edit", "cards.move", "cards.complete", "comments.write"] },
        { "board": "s", "permissions": ["cards.read"] }
    ] })).await.json()["secret"].as_str().unwrap().to_string();
    macro_rules! h { ($m:expr, $p:expr, $b:expr) => { t.key_req($m, &$p, &helper, $b, None, None) }; }
    let board = h!("GET", "/api/v1/boards/b", None).await.json();
    assert_eq!(board["buckets"].as_array().unwrap().len(), 2);
    let all = h!("GET", "/api/v1/boards/b/cards", None).await.json();
    assert_eq!(all["cards"].as_array().unwrap().len(), 3);
    assert_eq!(h!("GET", "/api/v1/boards/b/cards?q=secret", None).await.json()["cards"][0]["id"], "b-secret");
    let r = h!("PATCH", "/api/v1/cards/b-c", Some(json!({ "title": "Paint the fence", "bucket": "Private", "progress": "completed", "addChecklist": ["Buy paint"] }))).await;
    assert!(r.ok(), "{}", r.text);
    let c = r.json()["card"].clone();
    assert_eq!((c["title"].as_str(), c["bucket"]["title"].as_str(), c["progress"].as_str()), (Some("Paint the fence"), Some("Private"), Some("completed")));
    assert_eq!(c["checklist"][0]["text"], "Buy paint");
    assert!(h!("POST", "/api/v1/cards/b-c/comments", Some(json!({ "text": "Done, see photos" }))).await.ok());
    let c = h!("GET", "/api/v1/cards/b-c", None).await.json();
    assert_eq!((c["comments"][0]["text"].as_str(), c["comments"][0]["author"].as_str()), (Some("Done, see photos"), Some("Pat")));
    assert_eq!(h!("PATCH", "/api/v1/cards/b-c", Some(json!({ "archived": true }))).await.status, 403);
    assert_eq!(h!("DELETE", "/api/v1/cards/b-c", None).await.status, 403);
    // A change that needs one missing permission saves nothing.
    assert_eq!(h!("PATCH", "/api/v1/cards/b-c", Some(json!({ "title": "Half", "assignees": ["Pat"] }))).await.status, 403);
    assert_eq!(t.card(&pat, "b-c").await["title"], "Paint the fence");
    // Sam sees what the key did, as Pat's change.
    assert!(h!("GET", "/api/v1/boards/s/cards", None).await.ok());
    assert_eq!(h!("PATCH", "/api/v1/cards/s-c", Some(json!({ "title": "x" }))).await.status, 403, "read only on Sam's board");

    // Off the board, the key is off it too.
    let pat_id = t.id_of(&pat).await;
    assert!(t.req("DELETE", &format!("/api/boards/s/members/{pat_id}"), Some(&sam), None, Some("http://zomello.test")).await.ok());
    assert_eq!(h!("GET", "/api/v1/boards/s/cards", None).await.status, 404);

    // The log, turning a key off, and the admin's switch.
    let log = t.get(&format!("/api/keys/{fb_id}/log"), &pat).await.json();
    assert!(log.as_array().unwrap().iter().any(|l| l["status"] == 201 && l["method"] == "POST"));
    assert_eq!(t.get(&format!("/api/keys/{fb_id}/log"), &sam).await.status, 404, "not Sam's key");
    assert_eq!(t.req("PATCH", &format!("/api/keys/{fb_id}"), Some(&pat), Some(json!({ "disabled": true })), Some("http://zomello.test")).await.status, 200);
    assert_eq!(k!("GET", "/api/v1", None).await.status, 401);
    assert_eq!(t.req("PATCH", &format!("/api/keys/{fb_id}"), Some(&pat), Some(json!({ "disabled": false })), Some("http://zomello.test")).await.status, 403, "turning it back on takes the password");
    assert!(t.post("/api/admin/api-keys", &pat, json!({ "policy": "off" })).await.ok());
    assert_eq!(h!("GET", "/api/v1", None).await.status, 401);
    assert_eq!(t.post("/api/admin/api-keys", &sam, json!({ "policy": "everyone" })).await.status, 403);
    assert!(t.post("/api/admin/api-keys", &pat, json!({ "policy": "everyone" })).await.ok());
    assert!(h!("GET", "/api/v1", None).await.ok());
    assert!(make!(&sam, json!({ "name": "Sam's", "password": "sam-pass-123", "grants": [{ "board": "s", "permissions": ["cards.read"] }] })).await.ok());
    assert!(t.req("DELETE", &format!("/api/keys/{fb_id}"), Some(&pat), None, Some("http://zomello.test")).await.ok());
    assert_eq!(k!("GET", "/api/v1", None).await.status, 401);
}
