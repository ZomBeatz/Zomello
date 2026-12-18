import { useEffect, useMemo, useState } from "react";
import { Copy, History, KeyRound, Pencil, Plug, Power, Trash2, X } from "lucide-react";
import { useStore } from "../store";
import { accessKeys, me, type AccessKey, type KeyGrant, type KeyLogLine, type KeyPolicy } from "../server";
import { copyText } from "../clipboard";
import { ask, Modal } from "./ui";
import { formatDistanceToNow, tr } from "../i18n";

const errText = (e: unknown) => String(e instanceof Error ? e.message : e);
const toast = (t: string) => useStore.getState().toast(t);

/** What each permission lets a key do, in the order they're shown. */
function permLabels(): [string, string][] {
  return [
    ["board.read", tr("See the board: buckets, labels, fields and people")],
    ["cards.read", tr("See cards")],
    ["comments.read", tr("See comments")],
    ["cards.create", tr("Add cards")],
    ["cards.edit", tr("Change cards: title, description, dates, priority, labels, checklist")],
    ["cards.assign", tr("Assign people")],
    ["cards.move", tr("Move cards between buckets")],
    ["cards.complete", tr("Mark cards and checklist items done")],
    ["comments.write", tr("Write comments")],
    ["cards.archive", tr("Archive and restore cards")],
    ["cards.delete", tr("Delete cards")],
  ];
}

const READ = ["board.read", "cards.read", "comments.read"];
function presets(): { id: string; name: string; perms: string[] }[] {
  return [
    { id: "feedback", name: tr("Send in requests"), perms: ["cards.create"] },
    { id: "read", name: tr("Read only"), perms: READ },
    { id: "helper", name: tr("Helper (read and work)"), perms: [...READ, "cards.create", "cards.edit", "cards.move", "cards.complete", "comments.write"] },
  ];
}

/** Zomello Server: keys that let another app, or an AI helper, use some of your boards (server/src/api.rs). */
export function AccessKeysPanel() {
  const [data, setData] = useState<Awaited<ReturnType<typeof accessKeys.list>> | null>(null);
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<AccessKey | "new" | null>(null);
  const [secret, setSecret] = useState<{ name: string; secret: string } | null>(null);
  const [log, setLog] = useState<AccessKey | null>(null);
  const [turnOn, setTurnOn] = useState<AccessKey | null>(null);
  const load = () => accessKeys.list(all).then(setData, () => setData(null));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void load(), [all]);
  if (!data) return null;
  const admin = !!me?.isAdmin;

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      if (done) toast(done);
    } catch (e) {
      toast(errText(e));
    }
    await load();
  };
  const turn = async (k: AccessKey) => {
    if (!k.disabled) return run(() => accessKeys.update(k.id, { disabled: true }), tr("Key turned off"));
    setTurnOn(k);
  };
  const remove = async (k: AccessKey) => {
    if (!(await ask(tr("Delete “{name}”? Apps using it stop working right away. This can't be undone.", { name: k.name }), { okText: tr("Delete"), danger: true }))) return;
    await run(() => accessKeys.remove(k.id), tr("Key deleted"));
  };

  return (
    <section className="panel" id="set-keys">
      <h3>
        <Plug size={15} />{" "}{tr("Access keys for other apps")}
      </h3>
      <p className="muted small">
        {tr("A key lets another app, or an AI helper, use some of your boards through Zomello's API: send requests into a bucket, read cards, or do work on them. You pick the boards, the buckets and each thing it may do. A key never reaches more than you can, everything it does is listed under Activity, and you can turn it off at any time.")}
      </p>
      {admin && (
        <div className="field-row">
          <label>{tr("Who can make keys")}</label>
          <select value={data.policy} onChange={(e) => void run(() => accessKeys.setPolicy(e.target.value as KeyPolicy), tr("Saved"))}>
            <option value="off">{tr("Nobody (every key stops working)")}</option>
            <option value="admins">{tr("Admins")}</option>
            <option value="everyone">{tr("Everyone")}</option>
          </select>
        </div>
      )}
      {!data.canMake && <p className="small">{tr("Access keys are turned off for your account. Your server's admin can turn them on.")}</p>}
      {admin && (
        <label className="row gap-sm small">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> {tr("Show everyone's keys")}
        </label>
      )}
      <ul className="key-list">
        {data.keys.map((k) => {
          const mine = k.ownerId === me?.id;
          const expired = k.expires !== null && k.expires * 1000 < Date.now();
          return (
            <li key={k.id} className={k.disabled || expired ? "off" : ""}>
              <div className="grow">
                <b>{k.name}</b> <code className="muted small">zmk_…{k.hint}</code>
                {!mine && <span className="muted small"> · {k.owner}</span>}
                {k.disabled && <span className="chip small">{tr("Off")}</span>}
                {expired && <span className="chip small">{tr("Expired")}</span>}
                <div className="muted small">
                  {summary(k)}
                  {" · "}
                  {k.lastUsed ? tr("last used {ago}", { ago: formatDistanceToNow(k.lastUsed * 1000, { addSuffix: true }) }) : tr("never used")}
                  {k.expires && !expired ? ` · ${tr("ends {ago}", { ago: formatDistanceToNow(k.expires * 1000, { addSuffix: true }) })}` : ""}
                </div>
              </div>
              <button className="icon-btn" title={tr("Activity")} aria-label={tr("Activity")} onClick={() => setLog(k)}>
                <History size={15} />
              </button>
              {mine && (
                <button className="icon-btn" title={tr("Change what it can do")} aria-label={tr("Change what it can do")} onClick={() => setEditing(k)}>
                  <Pencil size={15} />
                </button>
              )}
              {(mine || !k.disabled) && (
                <button className="icon-btn" title={k.disabled ? tr("Turn on") : tr("Turn off")} aria-label={k.disabled ? tr("Turn on") : tr("Turn off")} onClick={() => void turn(k)}>
                  <Power size={15} />
                </button>
              )}
              <button className="icon-btn" title={tr("Delete")} aria-label={tr("Delete")} onClick={() => void remove(k)}>
                <Trash2 size={15} />
              </button>
            </li>
          );
        })}
      </ul>
      {data.canMake && (
        <button className="btn sm" onClick={() => setEditing("new")}>
          <KeyRound size={14} />{" "}{tr("New key")}
        </button>
      )}
      {editing && (
        <KeyEditor
          key0={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(made) => {
            setEditing(null);
            if (made) setSecret(made);
            void load();
          }}
        />
      )}
      {secret && (
        <SecretShown
          name={secret.name}
          secret={secret.secret}
          onClose={() => {
            setSecret(null);
            void load();
          }}
        />
      )}
      {log && (
        <KeyActivity
          k={log}
          onClose={() => {
            setLog(null);
            void load();
          }}
        />
      )}
      {turnOn && (
        <PasswordAsk
          title={tr("Turn “{name}” back on?", { name: turnOn.name })}
          okText={tr("Turn on")}
          onClose={() => setTurnOn(null)}
          onOk={async (password) => {
            await accessKeys.update(turnOn.id, { disabled: false, password });
            setTurnOn(null);
            toast(tr("Key turned on"));
            await load();
          }}
        />
      )}
    </section>
  );
}

/** "2 boards · Add cards", "All your boards · 5 permissions". */
function summary(k: AccessKey): string {
  const boards = useStore.getState().data.boards;
  const where = k.grants.some((g) => g.board === "*")
    ? tr("All your boards")
    : k.grants.length === 1
      ? (boards[k.grants[0].board]?.title ?? tr("1 board"))
      : tr("{n} boards", { n: k.grants.length });
  const perms = new Set(k.grants.flatMap((g) => g.permissions));
  const what = perms.size === 1 ? (permLabels().find(([p]) => perms.has(p))?.[1] ?? "") : tr("{n} permissions", { n: perms.size });
  return `${where} · ${what}`;
}

function PasswordAsk({ title, okText, onClose, onOk }: { title: string; okText: string; onClose: () => void; onOk: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  return (
    <Modal onClose={onClose} width={420} className="key-modal key-editor">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onOk(password).catch((er) => setError(errText(er)));
        }}
      >
        <h3>{title}</h3>
        <label className="step-title">{tr("Your password")}</label>
        <input type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p className="small danger-text">{error}</p>}
        <div className="row gap-sm modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            {tr("Cancel")}
          </button>
          <button className="btn primary" disabled={!password}>
            {okText}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Making a key, or changing what one may do. */
function KeyEditor({ key0, onClose, onSaved }: { key0: AccessKey | null; onClose: () => void; onSaved: (made?: { name: string; secret: string }) => void }) {
  const boards = useStore((s) => s.data.boards);
  const lists = useStore((s) => s.data.lists);
  const boardList = useMemo(() => Object.values(boards).filter((b) => !b.archived).sort((a, b) => a.title.localeCompare(b.title)), [boards]);
  const [name, setName] = useState(key0?.name ?? "");
  const [everyBoard, setEveryBoard] = useState(key0?.grants.some((g) => g.board === "*") ?? false);
  const [grants, setGrants] = useState<Record<string, KeyGrant>>(() => Object.fromEntries((key0?.grants ?? []).map((g) => [g.board, g])));
  const [origins, setOrigins] = useState((key0?.origins ?? []).join("\n"));
  const [days, setDays] = useState(0);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const allGrant = grants["*"] ?? { board: "*", buckets: null, permissions: presets()[1].perms };

  const setGrant = (board: string, g: KeyGrant | null) =>
    setGrants((all) => {
      const next = { ...all };
      if (g) next[board] = g;
      else delete next[board];
      return next;
    });
  const picked = everyBoard ? [allGrant] : Object.values(grants).filter((g) => g.board !== "*");

  const save = async () => {
    setBusy(true);
    setError("");
    const body = { name: name.trim(), password, grants: picked, origins: origins.split(/\s+/).filter(Boolean), expiresDays: days };
    try {
      if (key0) {
        await accessKeys.update(key0.id, { ...body, expiresDays: days || undefined });
        onSaved();
      } else {
        const r = await accessKeys.create(body);
        onSaved({ name: r.key.name, secret: r.secret });
      }
    } catch (e) {
      setError(errText(e));
    }
    setBusy(false);
  };

  return (
    <Modal onClose={onClose} width={640} className="key-modal key-editor">
      <h3>{key0 ? tr("Change “{name}”", { name: key0.name }) : tr("New access key")}</h3>
      <label className="step-title">{tr("Name")}</label>
      <input value={name} maxLength={60} placeholder={tr("The app that will use it, like Echelon or Claude")} onChange={(e) => setName(e.target.value)} />

      <label className="step-title">{tr("Boards")}</label>
      <label className="row gap-sm">
        <input type="checkbox" checked={everyBoard} onChange={(e) => setEveryBoard(e.target.checked)} /> {tr("All my boards, now and later")}
      </label>
      {everyBoard ? (
        <PermPicker value={allGrant.permissions} onChange={(permissions) => setGrant("*", { ...allGrant, permissions })} />
      ) : (
        <ul className="key-boards">
          {boardList.map((b) => {
            const g = grants[b.id];
            const buckets = Object.values(lists).filter((l) => l.boardId === b.id && !l.archived).sort((x, y) => x.order - y.order);
            return (
              <li key={b.id}>
                <label className="row gap-sm">
                  <input type="checkbox" checked={!!g} onChange={(e) => setGrant(b.id, e.target.checked ? { board: b.id, buckets: null, permissions: presets()[0].perms } : null)} />
                  <b>
                    {b.icon ? `${b.icon} ` : ""}
                    {b.title}
                  </b>
                </label>
                {g && (
                  <div className="key-board-detail">
                    <div className="row gap-sm wrap small">
                      <span className="muted">{tr("Buckets:")}</span>
                      <label className="row gap-xs">
                        <input type="checkbox" checked={g.buckets === null} onChange={(e) => setGrant(b.id, { ...g, buckets: e.target.checked ? null : [] })} /> {tr("All")}
                      </label>
                      {g.buckets !== null &&
                        buckets.map((l) => (
                          <label key={l.id} className="row gap-xs">
                            <input
                              type="checkbox"
                              checked={g.buckets!.includes(l.id)}
                              onChange={(e) => setGrant(b.id, { ...g, buckets: e.target.checked ? [...g.buckets!, l.id] : g.buckets!.filter((x) => x !== l.id) })}
                            />{" "}
                            {l.title}
                          </label>
                        ))}
                    </div>
                    <PermPicker value={g.permissions} onChange={(permissions) => setGrant(b.id, { ...g, permissions })} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <label className="step-title">{tr("Websites (optional)")}</label>
      <p className="muted small">
        {tr("Only for web pages that call Zomello straight from the browser, like an app on SharePoint. One address per line, like https://contoso.sharepoint.com. Leave it empty for apps and AI helpers that run elsewhere: the key then can't be used from any web page.")}
      </p>
      <textarea rows={2} value={origins} onChange={(e) => setOrigins(e.target.value)} placeholder="https://example.com" />

      <label className="step-title">{key0 ? tr("Ends (leave as is, or set a new end)") : tr("Ends")}</label>
      <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
        <option value={0}>{key0 ? tr("Leave as is") : tr("Never")}</option>
        <option value={7}>{tr("In 7 days")}</option>
        <option value={30}>{tr("In 30 days")}</option>
        <option value={90}>{tr("In 90 days")}</option>
        <option value={365}>{tr("In a year")}</option>
      </select>

      <label className="step-title">{tr("Your password")}</label>
      <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      {error && <p className="small danger-text">{error}</p>}
      <div className="row gap-sm modal-actions">
        <button className="btn ghost" onClick={onClose}>
          {tr("Cancel")}
        </button>
        <button className="btn primary" disabled={busy || !name.trim() || !password || picked.length === 0 || picked.some((g) => g.permissions.length === 0)} onClick={() => void save()}>
          {key0 ? tr("Save") : tr("Make the key")}
        </button>
      </div>
    </Modal>
  );
}

/** The presets, then each permission on its own. */
function PermPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  return (
    <div className="key-perms">
      <div className="seg small">
        {presets().map((p) => (
          <button key={p.id} className={same(value, p.perms) ? "active" : ""} onClick={() => onChange(p.perms)}>
            {p.name}
          </button>
        ))}
      </div>
      <div className="key-perm-list">
        {permLabels().map(([p, label]) => (
          <label key={p} className="row gap-sm small">
            <input type="checkbox" checked={value.includes(p)} onChange={(e) => onChange(e.target.checked ? [...value, p] : value.filter((x) => x !== p))} />
            <span>
              {label} <code className="muted">{p}</code>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

/** The new key, shown once. */
function SecretShown({ name, secret, onClose }: { name: string; secret: string; onClose: () => void }) {
  const base = location.origin;
  return (
    <Modal onClose={onClose} width={560} className="key-modal">
      <h3>{tr("“{name}” is ready", { name })}</h3>
      <p className="small">{tr("Copy the key now. It's shown only once: Zomello keeps just a scrambled copy. Keep it as private as a password.")}</p>
      <div className="row gap-sm">
        <code className="grow key-secret">{secret}</code>
        <button className="btn sm" onClick={() => void copyText(secret, tr("Copied the key"))}>
          <Copy size={14} />{" "}{tr("Copy")}
        </button>
      </div>
      <p className="muted small">
        {tr("The app sends it with each request, as Authorization: Bearer and the key. To see what it reaches:")}
      </p>
      <code className="key-secret small">{`curl -H "Authorization: Bearer ${secret.slice(0, 8)}…" ${base}/api/v1`}</code>
      <div className="row modal-actions">
        <button className="btn primary" onClick={onClose}>
          {tr("Done")}
        </button>
      </div>
    </Modal>
  );
}

function KeyActivity({ k, onClose }: { k: AccessKey; onClose: () => void }) {
  const [lines, setLines] = useState<KeyLogLine[] | null>(null);
  useEffect(() => void accessKeys.log(k.id).then(setLines, () => setLines([])), [k.id]);
  return (
    <Modal onClose={onClose} width={640} className="key-modal">
      <div className="row">
        <h3 className="grow">{tr("What “{name}” did", { name: k.name })}</h3>
        <button className="icon-btn" onClick={onClose} aria-label={tr("Close")}>
          <X size={18} />
        </button>
      </div>
      {lines?.length === 0 && <p className="muted small">{tr("Nothing yet.")}</p>}
      <ul className="key-log">
        {lines?.map((l, i) => (
          <li key={i} className={l.status >= 400 ? "refused" : ""}>
            <span className="muted">{new Date(l.at * 1000).toLocaleString()}</span> <code>{l.method}</code> <code className="grow">{l.path}</code> <b>{l.status}</b>
            {l.origin && <span className="muted"> · {l.origin}</span>}
          </li>
        ))}
      </ul>
    </Modal>
  );
}
