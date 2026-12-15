import { useEffect, useState } from "react";

import { BellRing, Copy, Download, Eraser, HardDrive, KeyRound, Link2, Plus, RefreshCw, Shield, ShieldOff, Trash2, UserCheck, UserPlus, UserX, X } from "lucide-react";
import { admin, me, setServerShrinks, type AdminBoard, type AdminUser, type SignInLink } from "../server";
import { CertHint } from "./ServerGate";
import { JoinLink, SafetyPanel } from "./Social";
import { useStore } from "../store";
import { ask, Avatar, InlineEdit } from "./ui";
import { copyText } from "../clipboard";
import { plural, tr, trx, formatDistanceToNow } from "../i18n";

const bytes = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n > 0 ? `${Math.max(1, Math.round(n / 1e3))} KB` : "0 KB");
const ago = (secs: number | null) => (secs ? formatDistanceToNow(secs * 1000, { addSuffix: true }) : "never");

/** What to send someone so they can sign in: the address, their account, and where to use it. */
let publicUrl: string | null = null;
function signInDetails(name: string, username: string, password: string) {
  const address = publicUrl || location.origin;
  return [
    tr("Zomello sign-in for {name}", { name }),
    tr("Address: {address}", { address }),
    tr("Username: {username}", { username }),
    tr("Password: {password}", { password }),
    "",
    tr("Open the address in a browser (on a phone you can then install it as an app), or in the Zomello app: Settings → Zomello Servers → add {address}.", { address }),
    tr("You can change your password in Settings once you're in."),
  ].join("\n");
}

/** What to send someone with their sign-in link (they pick their own password with it). */
function linkMessage(name: string, username: string, link: SignInLink) {
  const url = (publicUrl || location.origin).replace(/\/$/, "") + link.path;
  return [
    tr("Hi {name}, here's your Zomello sign-in link:", { name }),
    url,
    tr("Open it, pick a password, and you're in. It works once, until {date}. Your username is {username}.", { date: new Date(link.until).toLocaleDateString(), username }),
  ].join("\n");
}

/** A readable temporary password, e.g. "maple-river-comet-4821" (about 40 bits: fine with the sign-in limit). */
function tempPassword() {
  const words = [
    "maple", "river", "comet", "tiger", "lemon", "harbor", "pixel", "cedar", "ember", "nova", "otter", "violet", "basil", "echo", "falcon", "garnet",
    "hazel", "indigo", "jasper", "kettle", "lantern", "meadow", "nectar", "orbit", "pepper", "quartz", "raven", "saddle", "timber", "umber", "velvet", "willow",
  ];
  const n = () => crypto.getRandomValues(new Uint32Array(1))[0];
  const pick = () => words[n() % words.length];
  return `${pick()}-${pick()}-${pick()}-${1000 + (n() % 9000)}`;
}

/** A sign-in link, ready to send. */
function LinkToSend({ text, onDone, title }: { text: string; onDone: () => void; title?: string }) {
  return (
    <div className="admin-created">
      {title && (
        <p>
          <b>{title}</b>
        </p>
      )}
      <p className="small">{tr("Send this to them (text, email or chat). Anyone with the link can use it, so send it only to them.")}</p>
      <pre>{text}</pre>
      <div className="row gap-sm">
        <button className="btn sm primary" onClick={() => void copyText(text)}>
          <Copy size={14} />{" "}{tr("Copy")}
        </button>
        <button className="btn sm ghost" onClick={onDone}>
          {tr("Done")}
        </button>
      </div>
    </div>
  );
}

/** Zomello Server: manage people and boards (admins only). */
export function AdminPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [boards, setBoards] = useState<AdminBoard[]>([]);
  const [info, setInfo] = useState<Awaited<ReturnType<typeof admin.info>> | null>(null);
  const [error, setError] = useState("");
  const toast = (t: string) => useStore.getState().toast(t);

  const refresh = async () => {
    try {
      const [u, b, i] = await Promise.all([admin.users(), admin.boards(), admin.info()]);
      setUsers(u);
      setBoards(b);
      setInfo(i);
      publicUrl = i.publicUrl;
      setError("");
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    }
  };
  useEffect(() => void refresh(), []);

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      if (done) toast(done);
    } catch (e) {
      toast(String(e instanceof Error ? e.message : e));
    }
    await refresh();
  };

  if (!me?.isAdmin)
    return (
      <div className="page">
        <h1>{tr("Admin")}</h1>
        <p className="muted">{tr("Only admins can see this page.")}</p>
      </div>
    );

  const name = (id: string) => users.find((u) => u.id === id)?.displayName ?? "?";

  return (
    <div className="page admin">
      <div className="row between">
        <h1>{tr("Admin")}</h1>
        <button className="btn ghost sm" onClick={() => void refresh()}>
          <RefreshCw size={14} />{" "}{tr("Refresh")}
        </button>
      </div>
      {error && <p className="danger-text">{error}</p>}

      {info && (
        <section className="panel">
          <h3>{tr("Server")}</h3>
          <div className="admin-stats">
            <span>
              <b>{info.users}</b>{" "}{tr("people")}
            </span>
            <span>
              <b>{info.boards}</b>{" "}{tr("boards")}
            </span>
            <span>
              <b>{info.cards}</b>{" "}{tr("cards")}
            </span>
            <span>
              <b>{bytes(info.dbBytes + info.attachmentBytes)}</b>{" "}{tr("stored")}
            </span>
            <span className="muted">{trx("Zomello Server {version}", { version: info.version })}</span>
          </div>
          <p className="muted small">
            {tr("Everything lives in")}{" "}<code>{info.dataDir}</code>{" "}{tr("(the database plus attached files). A copy of the database is kept every day in its")}{" "}<code>{tr("backups")}</code>{" "}{tr("folder (last 14; all but the newest are packed to take less room).")}
          </p>
          <div className="row gap-sm wrap">
            <a className="btn sm" href="/api/admin/backup" download>
              <Download size={14} />{" "}{tr("Download a backup now")}
            </a>
            {info.backups[0] && <span className="muted small">{trx("Latest daily backup: {n}", { n: info.backups.find((b) => b.name.startsWith("zomello-2"))?.name ?? tr("none yet") })}</span>}
          </div>
          {info.selfCert && <CertHint />}
        </section>
      )}

      {info && <StoragePanel key={info.attachmentBytes} />}
      <PushPanel />

      <section className="panel">
        <h3>{tr("People")}</h3>
        <AddUser onAdded={refresh} />
        <JoinLink />
        <ul className="admin-list">
          {users.map((u) => (
            <UserRow key={u.id} user={u} isMe={u.id === me?.id} act={act} />
          ))}
        </ul>
      </section>

      <SafetyPanel />

      <section className="panel">
        <h3>{tr("Boards")}</h3>
        <p className="muted small">{tr("Every board on the server. Give a board to someone else, add or remove people, or delete it for everyone.")}</p>
        <ul className="admin-list">
          {boards.map((b) => (
            <li key={b.id} className="admin-board">
              <span className="board-dot" style={{ background: b.color }} />
              <div className="grow admin-main">
                <div className="row gap-sm wrap">
                  <b>{b.title}</b>
                  {b.archived && <span className="chip small">{tr("archived")}</span>}
                  <span className="muted small">
                    {trx("{cards} cards · changed {ago}", { cards: b.cards, ago: ago(b.updated) })}
                  </span>
                </div>
                <div className="row gap-sm wrap admin-members">
                  <label className="small muted">
                    {tr("Owner")}{" "}
                    <select value={b.ownerId} onChange={(e) => void act(() => admin.setOwner(b.id, e.target.value), tr("“{title}” now belongs to {name}", { title: b.title, name: name(e.target.value) }))}>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                  {b.members
                    .filter((m) => m.role !== "owner")
                    .map((m) => (
                      <span key={m.userId} className="chip">
                        <Avatar name={m.displayName} size={16} /> {m.displayName}
                        <button
                          className="icon-btn tiny"
                          title={tr("Remove {displayName} from this board", { displayName: m.displayName })}
                          aria-label={tr("Remove {displayName}", { displayName: m.displayName })}
                          onClick={() => void act(() => admin.removeMember(b.id, m.userId), tr("Removed {displayName} from “{title}”", { displayName: m.displayName, title: b.title }))}
                        >
                          <X size={11} />
                        </button>
                      </span>
                    ))}
                  <select
                    className="add-member"
                    value=""
                    onChange={(e) => e.target.value && void act(() => admin.addMember(b.id, e.target.value), tr("Added {name} to “{title}”", { name: name(e.target.value), title: b.title }))}
                  >
                    <option value="">{tr("+ Add someone…")}</option>
                    {users
                      .filter((u) => !b.members.some((m) => m.userId === u.id))
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.displayName}
                        </option>
                      ))}
                  </select>
                </div>
              </div>
              <button
                className="icon-btn danger"
                title={tr("Delete this board for everyone")}
                aria-label={tr("Delete board")}
                onClick={async () => {
                  if (await ask(tr("Delete “{title}” and its {cards} cards for everyone? This can't be undone (daily backups are kept).", { title: b.title, cards: b.cards }), { okText: tr("Delete board"), danger: true }))
                    void act(() => admin.deleteBoard(b.id), tr("Deleted “{title}”", { title: b.title }));
                }}
              >
                <Trash2 size={15} />
              </button>
            </li>
          ))}
          {boards.length === 0 && <li className="muted small">{tr("No boards yet.")}</li>}
        </ul>
      </section>
    </div>
  );
}

function UserRow({ user: u, isMe, act }: { user: AdminUser; isMe: boolean; act: (fn: () => Promise<unknown>, done?: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [resetting, setResetting] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const close = () => (setOpen(false), setResetting(null), setLink(null));
  const makeLink = () =>
    act(async () => {
      const l = await admin.signInLink(u.id);
      setLink(linkMessage(u.displayName, u.username, l));
    });
  return (
    <li className={`admin-user ${u.disabled ? "off" : ""}`}>
      <Avatar name={u.displayName} size={30} />
      <div className="grow admin-main">
        <div className="row gap-sm wrap">
          <InlineEdit value={u.displayName} onSave={(displayName) => void act(() => admin.updateUser(u.id, { displayName }), tr("Renamed"))} />
          <span className="muted small">@{u.username}</span>
          {u.isAdmin && <span className="chip small accent">{tr("Admin")}</span>}
          {u.disabled && <span className="chip small">{tr("Turned off")}</span>}
          {u.needsPassword && <span className="chip small">{tr("Hasn't used their sign-in link yet")}</span>}
          {u.twoStep && <span className="chip small ok">{tr("Two-step sign-in")}</span>}
          {isMe && <span className="muted small">{tr("(you)")}</span>}
        </div>
        <span className="muted small">
          
          {u.boards === 1 ? tr("On 1 board") : tr("On {boards} boards", { boards: u.boards })}{" "}{trx("({ownedBoards} their own) ·", { ownedBoards: u.ownedBoards })}{" "}
          {u.lastLogin ? tr("last signed in {ago}", { ago: ago(u.lastLogin) }) : tr("hasn't signed in yet")}
        </span>
        {open && link === null && resetting === null && (
          <div className="row gap-sm wrap admin-reset">
            <button className="btn sm primary" onClick={() => void makeLink()}>
              <Link2 size={14} />{" "}{u.needsPassword ? tr("Make a new sign-in link") : tr("Make a link to pick a new password")}
            </button>
            <button className="btn sm ghost" onClick={() => setResetting(tempPassword())}>
              {tr("Set a password yourself")}
            </button>
            <button className="btn sm ghost" onClick={close}>
              {tr("Cancel")}
            </button>
            {u.twoStep && !isMe && (
              <button
                className="btn sm ghost"
                onClick={async () => {
                  if (
                    await ask(
                      tr("Turn off two-step sign-in for {displayName}? Only do this if they lost their phone and their backup codes, and you're sure it's really them asking. They can turn it on again in Settings.", { displayName: u.displayName }),
                      { okText: tr("Turn it off"), danger: true },
                    )
                  )
                    void act(() => admin.updateUser(u.id, { twoStep: false }), tr("Two-step sign-in is off for {displayName}", { displayName: u.displayName }));
                }}
              >
                <ShieldOff size={14} />{" "}{tr("Turn off two-step sign-in")}
              </button>
            )}
            {!u.needsPassword && <span className="muted small">{tr("Their current password keeps working until they use the link.")}</span>}
          </div>
        )}
        {link !== null && <LinkToSend text={link} onDone={close} />}
        {resetting !== null && (
          <form
            className="row gap-sm wrap admin-reset"
            onSubmit={(e) => {
              e.preventDefault();
              const pw = resetting;
              void act(() => admin.updateUser(u.id, { password: pw }), tr("New password set for {displayName}", { displayName: u.displayName })).then(() => {
                void copyText(signInDetails(u.displayName, u.username, pw));
                close();
              });
            }}
          >
            <input value={resetting} onChange={(e) => setResetting(e.target.value)} />
            <button type="button" className="btn sm ghost" onClick={() => setResetting(tempPassword())}>
              {tr("New suggestion")}
            </button>
            <button className="btn sm primary" disabled={resetting.length < 8}>
              {tr("Set password & copy sign-in")}
            </button>
            <button type="button" className="btn sm ghost" onClick={close}>
              {tr("Cancel")}
            </button>
          </form>
        )}
      </div>
      <div className="row gap-xs admin-actions">
        <button className="icon-btn" title={tr("Sign-in link or new password")} aria-label={tr("Sign-in link or new password")} onClick={() => (open ? close() : setOpen(true))}>
          <KeyRound size={15} />
        </button>
        {!isMe && (
          <>
            <button
              className="icon-btn"
              title={u.isAdmin ? tr("Remove admin rights") : tr("Make admin")}
              aria-label={u.isAdmin ? tr("Remove admin rights") : tr("Make admin")}
              onClick={() => void act(() => admin.updateUser(u.id, { isAdmin: !u.isAdmin }), u.isAdmin ? tr("{displayName} is no longer an admin", { displayName: u.displayName }) : tr("{displayName} is now an admin", { displayName: u.displayName }))}
            >
              {u.isAdmin ? <ShieldOff size={15} /> : <Shield size={15} />}
            </button>
            <button
              className="icon-btn"
              title={u.disabled ? tr("Turn this account back on") : tr("Turn this account off (they're signed out and can't sign in)")}
              aria-label={u.disabled ? tr("Turn account on") : tr("Turn account off")}
              onClick={() => void act(() => admin.updateUser(u.id, { disabled: !u.disabled }), u.disabled ? tr("{displayName} can sign in again", { displayName: u.displayName }) : tr("{displayName} is turned off", { displayName: u.displayName }))}
            >
              {u.disabled ? <UserCheck size={15} /> : <UserX size={15} />}
            </button>
            <button
              className="icon-btn danger"
              title={tr("Delete this account")}
              aria-label={tr("Delete account")}
              onClick={async () => {
                if (
                  await ask(
                    tr("Delete {displayName}'s account? {n} This can't be undone.", { displayName: u.displayName, n: u.ownedBoards ? (u.ownedBoards === 1 ? tr("Their 1 board becomes yours, so nobody loses shared work.") : tr("Their {ownedBoards} boards become yours, so nobody loses shared work.", { ownedBoards: u.ownedBoards })) : "" }),
                    { okText: tr("Delete account"), danger: true },
                  )
                )
                  void act(() => admin.deleteUser(u.id), tr("Deleted {displayName}'s account", { displayName: u.displayName }));
              }}
            >
              <Trash2 size={15} />
            </button>
          </>
        )}
      </div>
    </li>
  );
}

function AddUser({ onAdded }: { onAdded: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  /** null: they get a sign-in link and pick their own password. */
  const [password, setPassword] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<string | null>(null);

  if (created) return <LinkToSend title={tr("Account created.")} text={created} onDone={() => setCreated(null)} />;

  if (!open)
    return (
      <button className="btn sm" onClick={() => setOpen(true)}>
        <UserPlus size={14} />{" "}{tr("Add a person")}
      </button>
    );

  return (
    <form
      className="admin-add"
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        try {
          const shown = name.trim() || username.trim();
          const login = username.trim().toLowerCase();
          const r = await admin.createUser({ username, displayName: shown, password: password ?? undefined, isAdmin });
          setCreated(r.link ? linkMessage(shown, login, r.link) : signInDetails(shown, login, password ?? ""));
          setOpen(false);
          setName("");
          setUsername("");
          setPassword(null);
          setIsAdmin(false);
          await onAdded();
        } catch (er) {
          setError(String(er instanceof Error ? er.message : er));
        }
      }}
    >
      <label>
        {tr("Name")}
        <input autoFocus placeholder={tr("Alex Rivera")} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        {tr("Username")}
        <input autoCapitalize="none" spellCheck={false} placeholder={tr("alex")} value={username} onChange={(e) => setUsername(e.target.value)} />
      </label>
      {password === null ? (
        <p className="muted small">
          {tr("You'll get a sign-in link to send them. They pick their own password with it.")}{" "}
          <button type="button" className="link-btn" onClick={() => setPassword(tempPassword())}>
            {tr("Set a password for them instead")}
          </button>
        </p>
      ) : (
        <label>
          {tr("Password")}
          <span className="row gap-sm">
            <input value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="button" className="icon-btn" title={tr("Suggest another")} aria-label={tr("Suggest another password")} onClick={() => setPassword(tempPassword())}>
              <RefreshCw size={14} />
            </button>
            <button type="button" className="btn sm ghost" onClick={() => setPassword(null)}>
              {tr("Send a link instead")}
            </button>
          </span>
        </label>
      )}
      <label className="check-row">
        <input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} />{" "}{tr("Admin (can manage people and boards)")}
      </label>
      {error && <p className="small danger-text">{error}</p>}
      <div className="row gap-sm">
        <button className="btn sm primary" disabled={!username.trim() || (password !== null && password.length < 8)}>
          <Plus size={14} />{" "}{tr("Create account")}
        </button>
        <button type="button" className="btn sm ghost" onClick={() => setOpen(false)}>
          {tr("Cancel")}
        </button>
      </div>
    </form>
  );
}

/** What takes room on the server, files nothing uses any more, and whether big photos are made smaller. */
/** Notifications while Zomello is closed: browsers get them from this server, phones through the relay. */
function PushPanel() {
  const [p, setP] = useState<Awaited<ReturnType<typeof admin.push>> | null>(null);
  const toast = (t: string) => useStore.getState().toast(t);
  useEffect(() => void admin.push().then(setP, () => {}), []);
  if (!p) return null;
  const change = async (on: boolean) => {
    if (!on && p.phones && !(await ask(tr("Stop notifications to phones? The {n} phones that get them now stop until this is turned back on and Zomello is opened on them again.", { n: p.phones }), { okText: tr("Stop them"), danger: true }))) return;
    try {
      await admin.setPush({ relay: on });
      setP(await admin.push());
    } catch (e) {
      toast(String(e instanceof Error ? e.message : e));
    }
  };
  return (
    <section className="panel" id="admin-push">
      <h3>
        <BellRing size={15} />{" "}{tr("Notifications while Zomello is closed")}
      </h3>
      <p className="muted small">
        {tr("Browsers: {browsers}. Phones and tablets: {phones}.", { browsers: p.browsers, phones: p.phones })}{" "}
        {tr("Browsers get them straight from this server.")}
      </p>
      <label className="check-row">
        <input type="checkbox" checked={!!p.relay} disabled={p.fixed} onChange={(e) => void change(e.target.checked)} />
        {tr("Send phones' notifications through ZomBeatz Media's relay")}
      </label>
      <p className="muted small">
        {tr("Android, iPhone and iPad only take notifications signed by the app's maker, so they go through a small relay run by ZomBeatz Media. It sees the phone's address and a message locked with that phone's own key: it can't read what the notification says, and keeps nothing.")}
        {p.fixed && " "}
        {p.fixed && tr("This is set where the server runs (ZOMELLO_PUSH_RELAY).")}
      </p>
    </section>
  );
}

function StoragePanel() {
  const [s, setS] = useState<Awaited<ReturnType<typeof admin.storage>> | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = (t: string) => useStore.getState().toast(t);
  const load = () => admin.storage().then(setS, (e) => toast(String(e instanceof Error ? e.message : e)));
  useEffect(() => void load(), []);
  if (!s) return null;
  const files = (n: number) => plural(n, tr("file"), tr("files"));
  const rows: [string, number][] = [
    [tr("Pictures"), s.pictures],
    [tr("Videos"), s.videos],
    [tr("Other files"), s.other],
    [tr("Database"), s.database],
    [tr("Backups ({n})", { n: s.backupCount }), s.backups],
  ];
  if (s.unused) rows.push([tr("Files nothing uses"), s.unusedBytes]);
  const removeNow = async () => {
    if (!(await ask(tr("Remove {files} nothing uses ({size}) now? If you later put back an older backup, its cards will be missing what's removed.", { files: files(s.unused), size: bytes(s.unusedBytes) }), { okText: tr("Remove"), danger: true }))) return;
    setBusy(true);
    try {
      const r = await admin.cleanStorage();
      toast(r.removed ? tr("Removed {files}, {size} freed", { files: files(r.removed), size: bytes(r.freed) }) : tr("Nothing to remove yet: files sent in the last day stay."));
    } catch (e) {
      toast(String(e instanceof Error ? e.message : e));
    }
    setBusy(false);
    await load();
  };
  return (
    <section className="panel" id="admin-storage">
      <h3>
        <HardDrive size={15} />{" "}{tr("Storage")}
      </h3>
      <dl className="storage-list">
        {rows.map(([label, n]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{bytes(n)}</dd>
          </div>
        ))}
        {s.free !== null && (
          <div className="storage-free">
            <dt>{tr("Free on the disk")}</dt>
            <dd>{bytes(s.free)}</dd>
          </div>
        )}
      </dl>
      <p className="muted small">
        {s.unused
          ? tr("{files} nothing uses any more (from deleted cards and the like). Unused files are removed {days} days after their last use, so a daily backup can still bring them back. The same file sent twice is kept once.", { files: files(s.unused), days: s.keepDays })
          : tr("Every stored file is in use. Files nothing uses any more are removed {days} days after their last use, and the same file sent twice is kept once.", { days: s.keepDays })}
      </p>
      {s.unused > 0 && (
        <button className="btn sm" disabled={busy} onClick={() => void removeNow()}>
          <Eraser size={14} />{" "}{tr("Remove them now")}
        </button>
      )}
      <label className="check-row">
        <input
          type="checkbox"
          checked={s.shrinkPhotos}
          onChange={async (e) => {
            const on = e.target.checked;
            try {
              await admin.setStorage({ shrinkPhotos: on });
              setServerShrinks(on);
              setS({ ...s, shrinkPhotos: on });
            } catch (er) {
              toast(String(er instanceof Error ? er.message : er));
            }
          }}
        />
        {tr("Make big photos smaller when they're attached")}
      </label>
      <p className="muted small">{tr("For everyone on this server: photos bigger than {n} pixels are saved at that size, still sharp on any screen and a fraction of the room. Other files are never changed. Turn it off to keep photos exactly as they're sent (for printing, say).", { n: 2560 })}</p>
    </section>
  );
}
