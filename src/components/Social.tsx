import { useEffect, useState } from "react";
import { create } from "zustand";
import { BellRing, CheckCheck, Copy, Flag, Inbox, Link2, Settings2, ShieldCheck, X } from "lucide-react";
import { api, logout } from "../server";
import { agreeToRules, inboxLine, inboxPreview, markSeen, openInboxItem, openNotificationSettings, sendReport, toggleBlock, tryIt, useSocial } from "../social";
import { useStore } from "../store";
import { answerInvitation, useInvites } from "../invites";
import { timeAgo } from "../utils";
import { copyText } from "../clipboard";
import { Avatar, Modal } from "./ui";
import { tr, trx } from "../i18n";

/** The server's starting house rules, in the reader's language (an admin's own text shows as written). */
const usualRules = () =>
  [
    tr("Be kind. No harassment, threats, hate or sexual content, and nothing illegal."),
    tr("Don't post other people's private information."),
    tr("If something isn't OK, report it or block the person. An admin of this server looks at reports, and can remove posts and accounts."),
  ].join("\n");

/** Shown once after signing in (and again when an admin changes the rules). */
function HouseRules() {
  const own = useSocial((s) => (s.ownRules ? s.houseRules : null));
  return (
    <Modal onClose={() => {}} width={480} className="house-rules">
      <h2>
        <ShieldCheck size={20} />{" "}{tr("House rules")}
      </h2>
      <p className="muted">{tr("Other people use this Zomello Server too. Before you start:")}</p>
      <ul>{(own ?? usualRules()).split("\n").filter(Boolean).map((l, i) => <li key={i}>{l}</li>)}</ul>
      <p className="muted small">{tr("This server is run by its own admin, not by ZomBeatz Media. About the app itself: info@zombeatzmedia.com.")}</p>
      <div className="row end gap">
        <button className="btn ghost" onClick={() => void logout().finally(() => location.reload())}>{tr("Sign out")}</button>
        <button className="btn primary" onClick={() => void agreeToRules()}>{tr("I agree")}</button>
      </div>
    </Modal>
  );
}

type ReportTarget = { kind: "message" | "comment" | "user"; id: string; cardId?: string; name: string };
const useReport = create<{ target: ReportTarget | null }>(() => ({ target: null }));
export const openReport = (target: ReportTarget) => useReport.setState({ target });

function ReportDialog({ target }: { target: ReportTarget }) {
  const [reason, setReason] = useState("");
  const close = () => useReport.setState({ target: null });
  return (
    <Modal onClose={close} width={420}>
      <form
        className="report-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await tryIt(sendReport({ kind: target.kind, id: target.id, cardId: target.cardId, reason }))) {
            useStore.getState().toast(tr("Thanks. The server's admins have your report."));
            close();
          }
        }}
      >
        <h2>
          <Flag size={18} />{" "}{target.kind === "user" ? trx("Report {name}", { name: target.name }) : target.kind === "comment" ? tr("Report this comment") : tr("Report this message")}
        </h2>
        <p className="muted small">{tr("It goes to this server's admins, with your name. The person isn't told.")}</p>
        <textarea autoFocus rows={3} maxLength={500} placeholder={tr("What's wrong with it? (optional)")} value={reason} onChange={(e) => setReason(e.target.value)} />
        <div className="row end gap">
          <button type="button" className="btn ghost" onClick={close}>{tr("Cancel")}</button>
          <button className="btn primary">{tr("Send report")}</button>
        </div>
      </form>
    </Modal>
  );
}

function InboxDialog() {
  const inbox = useSocial((s) => s.inbox);
  const invites = useInvites((s) => s.invites);
  useStore((s) => s.data);
  const close = () => useSocial.setState({ inboxOpen: false });
  // Opening the inbox reads it: the badge goes, but what was new stays bold until the inbox closes.
  // Invitations still waiting for an answer stay unread, so they aren't forgotten.
  const [fresh] = useState(() => new Set(useSocial.getState().inbox.filter((i) => !i.seen).map((i) => i.id)));
  useEffect(() => {
    const waiting = new Set(useInvites.getState().invites.map((x) => x.boardId));
    const items = useSocial.getState().inbox.filter((i) => !i.seen && !(i.kind === "invite" && i.boardId && waiting.has(i.boardId)));
    if (!items.length) return;
    if (items.length === useSocial.getState().inbox.filter((i) => !i.seen).length) markSeen();
    else items.forEach((i) => markSeen(i.id));
  }, []);
  return (
    <Modal onClose={close} width={520} className="customize">
      <header className="customize-head">
        <h2>
          <Inbox size={18} />{" "}{tr("Inbox")}
        </h2>
        <span className="grow" />
        {inbox.some((i) => !i.seen) && (
          <button className="btn sm ghost" onClick={() => markSeen()}>
            <CheckCheck size={14} />{" "}{tr("Mark all read")}
          </button>
        )}
        <button
          className="icon-btn"
          title={tr("Notification settings")}
          aria-label={tr("Notification settings")}
          onClick={() => {
            close();
            openNotificationSettings();
          }}
        >
          <Settings2 size={17} />
        </button>
        <button className="icon-btn" title={tr("Close")} aria-label={tr("Close")} onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="customize-body">
        {inbox.length === 0 && <p className="muted">{tr("Nothing yet. Mentions, cards assigned to you and news about cards you follow show up here.")}</p>}
        <ul className="inbox-list">
          {inbox.map((i) => {
            // An invitation waiting for an answer: answer it right here.
            const invite = i.kind === "invite" ? invites.find((x) => x.boardId === i.boardId) : undefined;
            return (
              <li key={i.id}>
                <button className={i.seen && !fresh.has(i.id) ? "" : "unseen"} onClick={() => openInboxItem(i)}>
                  <Avatar name={i.from} size={28} />
                  <span className="grow">
                    <span>{inboxLine(i)}</span>
                    {inboxPreview(i) && <small className="muted ellipsis">{inboxPreview(i)}</small>}
                    <small className="muted">{timeAgo(i.createdAt)}</small>
                  </span>
                </button>
                {invite && (
                  <div className="inbox-actions">
                    <button className="btn sm primary" onClick={() => (markSeen(i.id), void answerInvitation(invite, "accept"), close())}>
                      {tr("Accept")}
                    </button>
                    <button className="btn sm ghost" onClick={() => (markSeen(i.id), void answerInvitation(invite, "decline"))}>
                      {tr("Decline")}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Modal>
  );
}

/** House rules, inbox and report windows (Zomello Server only). */
export function SocialHost() {
  const agreed = useSocial((s) => s.agreed);
  const inboxOpen = useSocial((s) => s.inboxOpen);
  const target = useReport((s) => s.target);
  return (
    <>
      {agreed === false && <HouseRules />}
      {inboxOpen && <InboxDialog />}
      {target && <ReportDialog target={target} />}
    </>
  );
}

/** Settings > Account: people you blocked. */
export function BlockedPeople() {
  const blocked = useSocial((s) => s.blocked);
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    if (blocked.length) void api<{ id: string; displayName: string }[]>("/api/users").then((u) => setNames(Object.fromEntries(u.map((x) => [x.id, x.displayName])))).catch(() => {});
  }, [blocked]);
  if (!blocked.length) return null;
  return (
    <>
      <h4>{tr("Blocked people")}</h4>
      <ul className="share-list">
        {blocked.map((id) => (
          <li key={id}>
            <span className="grow">{names[id] ?? tr("Someone")}</span>
            <button className="btn sm ghost" onClick={() => void toggleBlock(id)}>{tr("Unblock")}</button>
          </li>
        ))}
      </ul>
    </>
  );
}

interface Report {
  id: number;
  kind: string;
  aboutId: string | null;
  about: string;
  text: string;
  reason: string;
  createdAt: number;
  by: string;
}

/** Admin page: reports, house rules and the word filter. */
export function SafetyPanel() {
  const [s, setS] = useState<{ reports: Report[]; houseRules: string; filter: boolean; words: string } | null>(null);
  const load = () => api<NonNullable<typeof s>>("/api/admin/safety").then(setS).catch(() => {});
  const reports = useSocial((x) => x.reports);
  useEffect(() => void load(), [reports]);
  if (!s) return null;
  const save = (json: object) => tryIt(api("/api/admin/safety", { method: "POST", json }).then(() => useStore.getState().toast(tr("Saved"))));
  const resolve = (id: number, action: string) => tryIt(api(`/api/admin/reports/${id}/${action}`, { method: "POST" })).then(() => (void load(), useSocial.getState().refresh()));
  return (
    <section className="panel">
      <h3>
        <ShieldCheck size={16} />{" "}{tr("Keeping it friendly")}
      </h3>
      <h4>{tr("Reports")}</h4>
      {s.reports.length === 0 && <p className="muted small">{tr("No open reports.")}</p>}
      <ul className="admin-list">
        {s.reports.map((r) => (
          <li key={r.id} className="report">
            <span className="small">{trx("{by} reported {about}, {when}", { by: r.by, about: r.about, when: timeAgo(r.createdAt) })}</span>
            {r.text && <blockquote>{r.text}</blockquote>}
            {r.reason && <span className="small">{trx("Why: {reason}", { reason: r.reason })}</span>}
            <span className="row gap-sm wrap">
              {r.kind !== "user" && <button className="btn sm danger-outline" onClick={() => void resolve(r.id, "remove")}>{tr("Remove the post")}</button>}
              <button className="btn sm ghost" onClick={() => void resolve(r.id, "dismiss")}>{tr("Close report")}</button>
            </span>
          </li>
        ))}
      </ul>
      <p className="muted small">{tr("To stop someone using the server, turn their account off under People.")}</p>
      <h4>{tr("House rules")}</h4>
      <textarea rows={5} value={s.houseRules} onChange={(e) => setS({ ...s, houseRules: e.target.value })} />
      <button className="btn sm" onClick={() => void save({ houseRules: s.houseRules })}>{tr("Save rules")}</button>
      <p className="muted small">{tr("Everyone agrees to these once. When you change them, they're shown again.")}</p>
      <h4>{tr("Word filter")}</h4>
      <label className="check-row">
        <input type="checkbox" checked={s.filter} onChange={(e) => (setS({ ...s, filter: e.target.checked }), void save({ filter: e.target.checked }))} />
        {tr("Star out the worst words in chats, comments and requests (English)")}
      </label>
      <textarea rows={3} placeholder={tr("Your own words to star out, one per line")} value={s.words} onChange={(e) => setS({ ...s, words: e.target.value })} />
      <button className="btn sm" onClick={() => void save({ words: s.words })}>{tr("Save words")}</button>
    </section>
  );
}

/** Admin page > People: a link that lets people make their own account. */
export function JoinLink() {
  type Link = { path: string; left: number; until: number } | null;
  const [link, setLink] = useState<Link>(null);
  const [people, setPeople] = useState(10);
  useEffect(() => void api<Link>("/api/admin/join").then(setLink).catch(() => {}), []);
  const make = (n: number) => tryIt(api<Link>("/api/admin/join", { method: "POST", json: { people: n, days: 7 } }).then(setLink));
  const url = link && `${location.origin}${link.path}`;
  return (
    <div className="join-link">
      {url ? (
        <>
          <div className="row gap-sm wrap">
            <code className="ellipsis grow">{url}</code>
            <button className="btn sm primary" onClick={() => void copyText(url)}>
              <Copy size={14} />{" "}{tr("Copy")}
            </button>
            <button className="btn sm ghost" onClick={() => void make(0)}>{tr("Turn off")}</button>
          </div>
          <p className="muted small">{trx("Anyone with this link can make an account. It works for {n} more, until {date}.", { n: link.left, date: new Date(link.until).toLocaleDateString() })}</p>
        </>
      ) : (
        <div className="row gap-sm wrap">
          <button className="btn sm" onClick={() => void make(people)}>
            <Link2 size={14} />{" "}{tr("Make a join link")}
          </button>
          <label className="row gap-sm small">
            {tr("People who can use it")}
            <input type="number" min={1} max={500} style={{ width: 70 }} value={people} onChange={(e) => setPeople(Math.max(1, Number(e.target.value) || 1))} />
          </label>
          <span className="muted small">{tr("It works for 7 days. They pick their own username and password.")}</span>
        </div>
      )}
    </div>
  );
}

/** Follow a card: news about it goes to your inbox. */
export function FollowButton({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button className={`btn ${on ? "accent" : ""}`} aria-pressed={on} title={tr("News about this card goes to your inbox")} onClick={onClick}>
      <BellRing size={14} /> {on ? tr("Following") : tr("Follow")}
    </button>
  );
}
