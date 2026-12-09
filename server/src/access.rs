//! What someone on a board may see and do, and which of their changes are kept.
//!
//! A board uses one of two permission styles, picked by its owner:
//! - **Simple:** each person can edit ("member"), check off ("check") or only view ("view").
//! - **Roles:** the owner makes roles (a name, a color, and what it may do, bucket by bucket), and gives
//!   each person one ("r:<role id>"). Roles higher in the list outrank the ones below.
//!
//! A role's rules are the same ones the app uses for people at home (src-tauri/src/people.rs), plus
//! `full` (anything on the board), `invite`, `chat` and `moderate`.

use rusqlite::{Connection, OptionalExtension};
use serde_json::{json, Value};

#[derive(Clone, Copy, PartialEq, PartialOrd, Debug)]
pub enum Bucket {
    Hidden,
    See,
    Work,
    Lead,
}

fn bucket_of(v: &Value) -> Option<Bucket> {
    match v.as_str()? {
        "hidden" => Some(Bucket::Hidden),
        "see" => Some(Bucket::See),
        "work" => Some(Bucket::Work),
        "lead" => Some(Bucket::Lead),
        _ => None,
    }
}

/// One person on one board.
#[derive(Clone)]
pub struct Access {
    pub owner: bool,
    /// May change anything on the board.
    pub edit: bool,
    pub invite: bool,
    pub moderate: bool,
    /// "none", "read" or "write".
    pub chat: &'static str,
    /// Place of their role in the list (lower outranks higher). The owner is -1.
    pub rank: i64,
    /// "edit", "check", "view" or "custom" (a role).
    pub level: &'static str,
    pub rules: Value,
}

/// The board's roles, highest first.
pub fn roles(db: &Connection, board: &str) -> Vec<Value> {
    db.query_row("SELECT roles FROM board_opts WHERE board_id = ?", [board], |r| r.get::<_, String>(0))
        .optional()
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// What `role` (as stored for a member) means on this board.
pub fn of_role(roles: &[Value], role: &str) -> Access {
    let simple = |level, chat, rules| Access { owner: false, edit: level == "edit", invite: false, moderate: false, chat, rank: i64::MAX, level, rules };
    match role {
        "owner" => Access { owner: true, edit: true, invite: true, moderate: true, chat: "write", rank: -1, level: "edit", rules: json!({}) },
        "member" => simple("edit", "write", json!({})),
        "check" => simple("check", "write", json!({ "otherBuckets": "see", "comment": true, "status": "own" })),
        _ => {
            let found = role.strip_prefix("r:").and_then(|id| roles.iter().position(|r| r["id"] == id));
            // "view", or a role that no longer exists.
            let Some(i) = found else { return simple("view", "read", json!({ "otherBuckets": "see" })) };
            let rules = roles[i]["rules"].clone();
            let yes = |k: &str| rules[k] == true;
            Access {
                owner: false,
                edit: yes("full"),
                invite: yes("invite"),
                moderate: yes("moderate"),
                chat: match rules["chat"].as_str() {
                    Some("none") => "none",
                    Some("read") => "read",
                    _ => "write",
                },
                rank: i as i64,
                level: if yes("full") { "edit" } else { "custom" },
                rules,
            }
        }
    }
}

/// What `user` may do on `board`. None: they aren't on it.
pub fn of(db: &Connection, board: &str, user: &str) -> Option<Access> {
    let role = crate::db::role_of(db, board, user)?;
    Some(of_role(&if role.starts_with("r:") { roles(db, board) } else { vec![] }, &role))
}

impl Access {
    pub fn bucket(&self, list: Option<&str>) -> Bucket {
        if self.edit {
            return Bucket::Lead;
        }
        list.and_then(|l| bucket_of(&self.rules["buckets"][l])).or_else(|| bucket_of(&self.rules["otherBuckets"])).unwrap_or(Bucket::See)
    }
    /// Can they see this bucket (and the cards in it)?
    pub fn sees(&self, list: Option<&str>) -> bool {
        self.bucket(list) != Bucket::Hidden
    }
    fn may(&self, k: &str) -> bool {
        self.rules[k] == true
    }
    fn may_set_priority(&self, p: &Value) -> bool {
        match self.rules["priorities"].as_array() {
            None => true,
            Some(ok) => ok.contains(p),
        }
    }
    /// What the app is told about your own access.
    pub fn mine(&self) -> Value {
        json!({ "level": self.level, "invite": self.invite, "moderate": self.moderate, "chat": self.chat, "rules": self.rules })
    }
}

/// `user` can see this card (it's on one of their boards, in a bucket that isn't hidden from them).
pub fn sees_card(db: &Connection, card: &str, user: &str) -> bool {
    let row: Option<(String, String)> = db.query_row("SELECT board_id, data FROM cards WHERE id = ?", [card], |r| Ok((r.get(0)?, r.get(1)?))).optional().ok().flatten();
    let Some((board, data)) = row else { return false };
    let v: Value = serde_json::from_str(&data).unwrap_or(Value::Null);
    of(db, &board, user).is_some_and(|a| a.sees(v["listId"].as_str()))
}

fn names(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect()
}

/// A new card from someone without full access: kept if they may add cards to that bucket.
pub fn new_card(new: &Value, a: &Access, person: &str, sees: &dyn Fn(&str) -> bool) -> Option<Value> {
    let here = a.bucket(new["listId"].as_str());
    if !a.may("create") || here < Bucket::Work || !a.may_set_priority(&new["priority"]) {
        return None;
    }
    let mut c = new.clone();
    // It can be theirs or nobody's, unless they're in charge of the bucket.
    if here < Bucket::Lead && !names(&new["assignees"]).is_empty() {
        let mine = names(&new["assignees"]).iter().any(|p| p == person);
        c["assignees"] = if mine && a.may("pickUp") { json!([person]) } else { json!([]) };
    }
    drop_hidden_links(&mut c, None, sees);
    Some(c)
}

/// They may archive or delete a card in this bucket.
pub fn may_delete(a: &Access, list: Option<&str>) -> bool {
    a.edit || a.may("archive") && a.bucket(list) >= Bucket::Work
}

/// A checklist item can mirror another card and shows its title. Nobody can point one at a card they
/// can't see, or the next save by someone who can would put that title here.
fn drop_hidden_links(card: &mut Value, old: Option<&Value>, sees: &dyn Fn(&str) -> bool) {
    let Some(items) = card["checklist"].as_array_mut() else { return };
    for item in items {
        let Some(target) = item["cardId"].as_str().map(str::to_string) else { continue };
        let had = old.and_then(|o| o["checklist"].as_array()).into_iter().flatten().any(|o| o["id"] == item["id"] && o["cardId"] == item["cardId"]);
        if !had && !sees(&target) {
            item["cardId"] = Value::Null;
        }
    }
}

/// Copy `key` from one card to another, keeping "not there" as not there.
fn copy(c: &mut Value, from: &Value, key: &str) {
    match from.get(key) {
        Some(v) => c[key] = v.clone(),
        None => {
            c.as_object_mut().map(|o| o.remove(key));
        }
    }
}

const DETAILS: [&str; 25] = [
    "title", "description", "startDate", "dueDate", "startTime", "dueTime", "labelIds", "fields", "cover", "coverImage", "coverSize", "effort", "checklist",
    "attachments", "recurrence", "estimate", "reminder", "links", "time", "sprintId", "badges", "myDay", "skipRules", "autoAssigned", "createdAt",
];

/// `old` with the changes from `new` that this person (their display name) may make.
pub fn merge_card(old: &Value, new: &Value, a: &Access, person: &str, sees: &dyn Fn(&str) -> bool) -> Value {
    let mut c = old.clone();
    let here = a.bucket(old["listId"].as_str());
    if here == Bucket::Hidden {
        return c;
    }
    let was = names(&old["assignees"]);
    let was_mine = was.iter().any(|p| p == person);
    let works = here >= Bucket::Work;

    // Who it's assigned to.
    let wanted = names(&new["assignees"]);
    let takes = wanted.iter().any(|p| p == person);
    if here == Bucket::Lead {
        copy(&mut c, new, "assignees");
    } else if a.may("pickUp") && was.is_empty() && takes {
        c["assignees"] = json!([person]);
    } else if a.may("handOff") && was_mine && !takes {
        let mut next: Vec<String> = was.iter().filter(|p| *p != person).cloned().collect();
        next.extend(wanted.into_iter().filter(|p| !was.contains(p)));
        c["assignees"] = json!(next);
    }
    let mine = names(&c["assignees"]).iter().any(|p| p == person);

    // What the card says and when.
    if a.may("details") && (works || mine) {
        for key in DETAILS {
            copy(&mut c, new, key);
        }
        drop_hidden_links(&mut c, Some(old), sees);
        if a.may_set_priority(&old["priority"]) && a.may_set_priority(&new["priority"]) {
            copy(&mut c, new, "priority");
        }
    }

    // Status and checklist ticks.
    let status = a.rules["status"].as_str().unwrap_or("none");
    let ticks = matches!(status, "own" | "any") && mine || status == "any" && works;
    for key in ["progress", "completedAt"] {
        if ticks {
            copy(&mut c, new, key);
        }
    }
    let (from, all) = if ticks { (new, false) } else { (old, true) };
    if let Some(items) = c["checklist"].as_array_mut() {
        for item in items {
            let done = from["checklist"].as_array().into_iter().flatten().find(|x| x["id"] == item["id"]).map(|x| x["done"].clone());
            match done {
                Some(done) => item["done"] = done,
                None if all => item["done"] = json!(false),
                None => {}
            }
        }
    }

    // Moving: between buckets they work in, or their own cards anywhere they can see.
    let to = new["listId"].as_str();
    if to != old["listId"].as_str() {
        let target = a.bucket(to);
        if works && target >= Bucket::Work || a.may("moveOwn") && mine && target >= Bucket::See {
            copy(&mut c, new, "listId");
            copy(&mut c, new, "order");
        }
    } else if works || a.may("moveOwn") && mine {
        copy(&mut c, new, "order");
    }
    if a.may("archive") && works {
        copy(&mut c, new, "archived");
    }

    // New comments only: never changing or removing anyone else's.
    if a.may("comment") {
        let known: Vec<&Value> = old["comments"].as_array().into_iter().flatten().map(|x| &x["id"]).collect();
        let mut all: Vec<Value> = new["comments"].as_array().into_iter().flatten().filter(|x| x["id"].is_string() && !known.contains(&&x["id"])).cloned().collect();
        if !all.is_empty() {
            all.extend(old["comments"].as_array().cloned().unwrap_or_default());
            c["comments"] = Value::Array(all);
        }
    }
    if c != *old {
        for key in ["activity", "updatedAt"] {
            copy(&mut c, new, key);
        }
    }
    c
}

#[cfg(test)]
mod tests {
    use super::*;

    fn card() -> Value {
        json!({ "id": "c", "title": "Bins", "listId": "todo", "assignees": ["Sam"], "progress": "notStarted", "priority": "medium",
            "checklist": [{ "id": "i", "text": "Out", "done": false }], "comments": [{ "id": "a", "text": "hi" }] })
    }

    #[test]
    fn checkers_tick_their_own_cards_and_comment_anywhere() {
        let old = card();
        let mut new = old.clone();
        new["title"] = json!("Renamed");
        new["progress"] = json!("completed");
        new["checklist"][0] = json!({ "id": "i", "text": "Changed", "done": true });
        new["comments"] = json!([{ "id": "b", "text": "done" }, { "id": "a", "text": "edited" }]);
        let check = of_role(&[], "check");
        let m = merge_card(&old, &new, &check, "Sam", &|_| true);
        assert_eq!(m["title"], "Bins");
        assert_eq!(m["progress"], "completed");
        assert_eq!(m["checklist"][0], json!({ "id": "i", "text": "Out", "done": true }));
        assert_eq!(m["comments"], json!([{ "id": "b", "text": "done" }, { "id": "a", "text": "hi" }]));
        // Someone else's card: comments only.
        let theirs = merge_card(&old, &new, &check, "Alex", &|_| true);
        assert_eq!(theirs["progress"], "notStarted");
        assert_eq!(theirs["comments"][0]["id"], "b");
        // View only: nothing at all.
        assert_eq!(merge_card(&old, &new, &of_role(&[], "view"), "Sam", &|_| true), old);
    }

    #[test]
    fn roles_follow_their_buckets() {
        let roles = [json!({ "id": "h", "rules": { "otherBuckets": "see", "buckets": { "todo": "work", "doing": "work", "secret": "hidden" }, "details": true, "create": true, "status": "none" } })];
        let a = of_role(&roles, "r:h");
        assert!(!a.sees(Some("secret")) && a.sees(Some("done")) && !a.edit);
        let old = card();
        let mut new = old.clone();
        new["title"] = json!("Bins out");
        new["listId"] = json!("doing");
        new["progress"] = json!("completed");
        new["checklist"] = json!([{ "id": "i", "text": "Out", "done": true }, { "id": "n", "text": "x", "done": false, "cardId": "hidden-card" }]);
        let m = merge_card(&old, &new, &a, "Kim", &|_| false);
        assert_eq!((m["title"].as_str(), m["listId"].as_str(), m["progress"].as_str()), (Some("Bins out"), Some("doing"), Some("notStarted")));
        assert_eq!(m["checklist"][0]["done"], false);
        assert_eq!(m["checklist"][1]["cardId"], Value::Null);
        new["listId"] = json!("done");
        assert_eq!(merge_card(&old, &new, &a, "Kim", &|_| true)["listId"], "todo");
        new["listId"] = json!("secret");
        assert!(new_card(&new, &a, "Kim", &|_| true).is_none());
        // A role that was deleted leaves you with view only.
        assert_eq!(of_role(&roles, "r:gone").level, "view");
    }
}
