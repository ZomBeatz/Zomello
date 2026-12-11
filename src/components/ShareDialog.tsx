import { useEffect, useState } from "react";
import { Ban, Copy, Crown, Flag, Globe, Link2, LogOut, MoreHorizontal, Send, UserMinus, UsersRound, X } from "lucide-react";
import type { Board, MemberRole } from "../types";
import { useStore } from "../store";
import {
  cancelInvite, directory, invite, leaveBoard, me, openBoards, publicLink, removeMember, setMemberRole, sharing, teams, transferBoard, type DirectoryUser, type Member, type Team,
} from "../server";
import { openTeams, toggleBlock, useSocial } from "../social";
import { BoardOptions } from "./BoardOptions";
import { copyText } from "../clipboard";
import { openReport } from "./Social";
import { Face } from "./Profile";
import { ask, Avatar, MenuItem, Modal, Popover } from "./ui";
import { plural, tr, trx } from "../i18n";

type Sharing = Awaited<ReturnType<typeof sharing>>;

/** What someone on a server board may do (the same levels as People on this board at home). */
const LEVELS: { role: Exclude<MemberRole, "owner">; name: string; hint: string }[] = [
  { role: "member", name: tr("Can edit"), hint: tr("Add, change, move and complete anything on the board") },
  { role: "check", name: tr("Check off"), hint: tr("Comment on any card; on cards assigned to them, set the status and tick checklist items") },
  { role: "view", name: tr("View only"), hint: tr("See the board and its cards, change nothing") },
];
const roleOf = (board: Board, role?: MemberRole) => board.roles?.find((r) => role === `r:${r.id}`);
export const levelName = (board: Board, role?: MemberRole) => roleOf(board, role)?.name ?? (role?.startsWith("r:") ? tr("View only") : (LEVELS.find((l) => l.role === role)?.name ?? tr("Can edit")));

/** What this person may hand out on a board: the simple levels, or its roles (people with an inviting role: the ones below theirs). */
function choicesFor(board: Board, all: boolean): { role: MemberRole; name: string; hint?: string }[] {
  if (board.style !== "roles") return LEVELS;
  const roles = board.roles ?? [];
  const mine = board.members?.find((m) => m.userId === me?.id)?.role;
  const from = all ? 0 : roles.findIndex((r) => mine === `r:${r.id}`) + 1;
  return roles.slice(from).map((r) => ({ role: `r:${r.id}` as const, name: r.name }));
}

function LevelPicker({ board, choices, value, onChange, label }: { board: Board; choices: ReturnType<typeof choicesFor>; value: MemberRole; onChange: (r: MemberRole) => void; label: string }) {
  // Someone can still have a plain level on a board with roles (an admin added them).
  const shown = choices.some((c) => c.role === value) ? choices : [{ role: value, name: levelName(board, value), hint: undefined }, ...choices];
  return (
    <select className="share-level" aria-label={label} value={value} title={shown.find((l) => l.role === value)?.hint} onChange={(e) => onChange(e.target.value as MemberRole)}>
      {shown.map((l) => (
        <option key={l.role} value={l.role} title={l.hint}>
          {l.name}
        </option>
      ))}
    </select>
  );
}

/** Zomello Server: who's on a board, inviting people, and leaving. */
export function ShareDialog({ board, onClose }: { board: Board; onClose: () => void }) {
  const [info, setInfo] = useState<Sharing | null>(null);
  const [people, setPeople] = useState<DirectoryUser[]>([]);
  const [username, setUsername] = useState("");
  const [picked, setRole] = useState<MemberRole>("member");
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const blocked = useSocial((x) => x.blocked);
  const owner = info?.ownerId === me?.id;
  const full = owner || !!me?.isAdmin;
  const canManage = full || !!board.mine?.invite;
  const choices = choicesFor(board, full);
  const role = choices.some((c) => c.role === picked) ? picked : (choices.find((c) => c.role === "r:editor") ?? choices[0])?.role ?? "view";
  // With an inviting role: only people whose role is below yours.
  const mayChange = (m: Member) => full || (canManage && m.userId !== me?.id && (m.role === "view" || choices.some((c) => c.role === m.role)));

  const refresh = () =>
    sharing(board.id)
      .then(setInfo)
      .catch((e) => setMsg({ text: String(e instanceof Error ? e.message : e), error: true }));
  useEffect(() => {
    void refresh();
    void directory().then(setPeople).catch(() => {});
  }, [board.id]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setMsg({ text: ok });
    } catch (e) {
      setMsg({ text: String(e instanceof Error ? e.message : e), error: true });
    }
    await refresh();
  };

  const invitable = people.filter((p) => !info?.members.some((m) => m.userId === p.id) && !info?.pending.some((x) => x.userId === p.id));

  return (
    <Modal onClose={onClose} width={520} className="share">
      <header className="customize-head">
        <h2>{trx("Share “{title}”", { title: board.title })}</h2>
        <button className="icon-btn" title={tr("Close")} aria-label={tr("Close")} onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <div className="customize-body share-body">
        {canManage && (
          <form
            className="share-invite"
            onSubmit={(e) => {
              e.preventDefault();
              const u = username.trim();
              if (!u) return;
              void run(() => invite(board.id, u, role), tr("Invited {n}. They'll see it on their Home page.", { n: people.find((p) => p.username === u.toLowerCase())?.displayName ?? u })).then(() => setUsername(""));
            }}
          >
            <input
              list="share-people"
              placeholder={tr("Username to invite")}
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
            <datalist id="share-people">
              {invitable.map((p) => (
                <option key={p.id} value={p.username}>
                  {p.displayName}
                </option>
              ))}
            </datalist>
            <LevelPicker board={board} choices={choices} value={role} onChange={setRole} label={tr("What they can do")} />
            <button className="btn primary" disabled={!username.trim()}>
              <Send size={14} />{" "}{tr("Invite")}
            </button>
          </form>
        )}
        {msg && <p className={`small ${msg.error ? "danger-text" : "ok-text"}`}>{msg.text}</p>}

        <h4>{tr("On this board")}</h4>
        <ul className="share-list">
          {info?.members.map((m: Member) => (
            <li key={m.userId}>
              <Face name={m.displayName} size={26} />
              <span className="grow">
                {m.displayName} <span className="muted small">@{m.username}</span>
                {m.userId === me?.id && <span className="muted small">{" "}{tr("(you)")}</span>}
                {m.team && <span className="muted small">{" · "}{tr("through {team}", { team: info.teams.find((t) => t.id === m.team)?.name ?? tr("a team") })}</span>}
              </span>
              {m.role === "owner" ? (
                <span className="chip small">
                  <Crown size={12} />{" "}{tr("Owner")}
                </span>
              ) : !mayChange(m) ? (
                m.role !== "member" && <span className="chip small">{levelName(board, m.role)}</span>
              ) : (
                mayChange(m) && (
                  <>
                    <LevelPicker
                      board={board}
                      choices={choices}
                      value={m.role}
                      label={tr("What {displayName} can do", { displayName: m.displayName })}
                      // Through a team: a role picked here is theirs, whatever happens to the team.
                      onChange={(r) => void run(() => setMemberRole(board.id, m.userId, r), m.team ? tr("{displayName}: {level}, on their own now (not through the team)", { displayName: m.displayName, level: levelName(board, r) }) : `${m.displayName}: ${levelName(board, r)}`)}
                    />
                    {owner && (
                      <button
                        className="btn sm ghost"
                        title={tr("Give the board to {displayName} (you stay on it)", { displayName: m.displayName })}
                        onClick={async () => {
                          if (await ask(tr("Make {displayName} the owner of “{title}”? You'll stay on the board, but only they can invite people or delete it.", { displayName: m.displayName, title: board.title }), { okText: tr("Make owner") }))
                            void run(() => transferBoard(board.id, m.userId), tr("{displayName} owns the board now", { displayName: m.displayName }));
                        }}
                      >
                        <Crown size={13} />{" "}{tr("Make owner")}
                      </button>
                    )}
                    {!m.team && (
                      <button
                        className="icon-btn"
                        title={tr("Remove {displayName}", { displayName: m.displayName })}
                        aria-label={tr("Remove {displayName}", { displayName: m.displayName })}
                        onClick={async () => {
                          if (await ask(tr("Remove {displayName} from “{title}”? The board disappears for them.", { displayName: m.displayName, title: board.title }), { okText: tr("Remove"), danger: true }))
                            void run(() => removeMember(board.id, m.userId), tr("Removed {displayName}", { displayName: m.displayName }));
                        }}
                      >
                        <UserMinus size={15} />
                      </button>
                    )}
                  </>
                )
              )}
              {m.userId !== me?.id && (
                <Popover
                  align="right"
                  trigger={(_, t) => (
                    <button className="icon-btn" title={tr("Report or block")} aria-label={tr("Report or block {name}", { name: m.displayName })} onClick={t}>
                      <MoreHorizontal size={15} />
                    </button>
                  )}
                >
                  {(close) => (
                    <div className="menu">
                      <MenuItem icon={<Flag size={14} />} onClick={() => (close(), openReport({ kind: "user", id: m.userId, name: m.displayName }))}>
                        {tr("Report…")}
                      </MenuItem>
                      <MenuItem icon={<Ban size={14} />} onClick={() => (close(), void toggleBlock(m.userId))}>
                        {blocked.includes(m.userId) ? tr("Unblock") : tr("Block")}
                      </MenuItem>
                    </div>
                  )}
                </Popover>
              )}
            </li>
          ))}
        </ul>

        {!!info?.pending.length && (
          <>
            <h4>{tr("Invited")}</h4>
            <ul className="share-list">
              {info.pending.map((p) => (
                <li key={p.id}>
                  <Avatar name={p.displayName} size={26} />
                  <span className="grow">
                    {p.displayName} <span className="muted small">{trx("@{username} · {toLowerCase} · waiting", { username: p.username, toLowerCase: levelName(board, p.role) })}</span>
                  </span>
                  {canManage && (
                    <button className="btn sm ghost" onClick={() => void run(() => cancelInvite(p.id), tr("Invitation cancelled"))}>
                      {tr("Cancel")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}

        {info && (canManage || info.teams.length > 0) && (
          <TeamsOnBoard board={board} info={info} choices={choices} canManage={canManage} full={full} run={run} />
        )}
        {info && full && <OpenToEveryone board={board} info={info} run={run} />}
        {info && full && <PublicLink board={board} info={info} run={run} />}

        {full && <BoardOptions board={board} onChanged={() => void refresh()} />}

        {info?.members.find((m) => m.userId === me?.id)?.team ? (
          <p className="muted small">
            {tr("You're on this board through a team. To leave the board, leave the team.")}{" "}
            <button className="link-btn" onClick={() => (onClose(), openTeams())}>
              {tr("Your teams")}
            </button>
          </p>
        ) : info && !owner && info.members.some((m) => m.userId === me?.id) && (
          <button
            className="btn danger-outline"
            onClick={async () => {
              if (!(await ask(tr("Leave “{title}”? It disappears from your boards until someone invites you again.", { title: board.title }), { okText: tr("Leave board"), danger: true }))) return;
              try {
                await leaveBoard(board.id);
                onClose();
                useStore.getState().toast(tr("You left “{title}”", { title: board.title }));
              } catch (e) {
                setMsg({ text: String(e instanceof Error ? e.message : e), error: true });
              }
            }}
          >
            <LogOut size={14} />{" "}{tr("Leave this board")}
          </button>
        )}
        {board.style !== "roles" && <p className="muted small">
          <b>{tr("Can edit:")}</b>{" "}{tr("add, change and complete anything.")}{" "}<b>{tr("Check off:")}</b>{" "}{tr("comment on any card, and set the status and tick checklist items on cards assigned to them.")}{" "}<b>{tr("View only:")}</b>{" "}{tr("see everything, change nothing. Only the owner can invite people, change what they can do, remove them, or delete the board.")}
        </p>}
      </div>
    </Modal>
  );
}

type Run = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

/** The teams the board is shared with, and sharing it with another of yours. */
function TeamsOnBoard({ board, info, choices, canManage, full, run }: { board: Board; info: Sharing; choices: ReturnType<typeof choicesFor>; canManage: boolean; full: boolean; run: Run }) {
  const [mine, setMine] = useState<Team[] | null>(null);
  const [teamId, setTeamId] = useState("");
  const [picked, setPicked] = useState<MemberRole>("member");
  useEffect(() => {
    if (canManage) void teams.list().then(setMine).catch(() => setMine([]));
  }, [canManage, info.teams.length]);
  const free = (mine ?? []).filter((t) => !info.teams.some((x) => x.id === t.id));
  const team = free.find((t) => t.id === teamId) ?? free[0];
  const role = choices.some((c) => c.role === picked) ? picked : (choices.find((c) => c.role === "r:editor") ?? choices[0])?.role ?? "view";
  // With an inviting role: only teams whose role is below yours.
  const mayChange = (r: MemberRole) => full || r === "view" || choices.some((c) => c.role === r);
  return (
    <>
      <h4>
        <UsersRound size={13} />{" "}{tr("Teams")}
      </h4>
      {info.teams.length > 0 && (
        <ul className="share-list">
          {info.teams.map((t) => (
            <li key={t.id}>
              <span className="team-icon" aria-hidden>
                <UsersRound size={14} />
              </span>
              <span className="grow">
                {t.name} <span className="muted small">{plural(t.people, tr("person"), tr("people"))}</span>
              </span>
              {canManage && mayChange(t.role) ? (
                <>
                  <LevelPicker
                    board={board}
                    choices={choices}
                    value={t.role}
                    label={tr("What the team {team} can do", { team: t.name })}
                    onChange={(r) => void run(() => teams.share(board.id, t.id, r), `${t.name}: ${levelName(board, r)}`)}
                  />
                  <button
                    className="icon-btn"
                    title={tr("Take {team} off this board", { team: t.name })}
                    aria-label={tr("Take {team} off this board", { team: t.name })}
                    onClick={async () => {
                      if (await ask(tr("Take the team “{team}” off “{title}”? People who are on the board only through the team lose it.", { team: t.name, title: board.title }), { okText: tr("Take off"), danger: true }))
                        void run(() => teams.unshare(board.id, t.id), tr("{team} is off this board", { team: t.name }));
                    }}
                  >
                    <X size={15} />
                  </button>
                </>
              ) : (
                <span className="chip small">{levelName(board, t.role)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage &&
        mine &&
        (team ? (
          <form
            className="share-invite"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => teams.share(board.id, team.id, role), tr("Shared with {team}. Everyone in it has the board now.", { team: team.name }));
            }}
          >
            <select aria-label={tr("Team")} value={team.id} onChange={(e) => setTeamId(e.target.value)}>
              {free.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <LevelPicker board={board} choices={choices} value={role} onChange={setPicked} label={tr("What the team can do")} />
            <button className="btn">
              <UsersRound size={14} />{" "}{tr("Share")}
            </button>
          </form>
        ) : (
          <p className="muted small">
            {mine.length ? tr("Every team you're in is on this board.") : tr("Share boards with a group of people at once: make a team in Settings > Teams.")}{" "}
            {!mine.length && (
              <button type="button" className="link-btn" onClick={openTeams}>
                {tr("Teams")}
              </button>
            )}
          </p>
        ))}
    </>
  );
}

/** The owner makes a read-only link anyone can open, no account needed. */
function PublicLink({ board, info, run }: { board: Board; info: Sharing; run: Run }) {
  const url = info.public ? publicLink.url(info.public) : "";
  return (
    <>
      <h4>
        <Link2 size={13} />{" "}{tr("Public link")}
      </h4>
      <label className="check-row">
        <input
          type="checkbox"
          checked={!!info.public}
          onChange={(e) =>
            void run(
              () => publicLink.set(board.id, e.target.checked),
              e.target.checked ? tr("Anyone with the link can see “{title}” now", { title: board.title }) : tr("The public link is off. The old link no longer works."),
            )
          }
        />
        <span>{tr("Anyone with the link can see this board, without an account")}</span>
      </label>
      {url && (
        <div className="row gap public-link-row">
          <input readOnly value={url} onFocus={(e) => e.target.select()} aria-label={tr("Public link")} />
          <button type="button" className="btn" onClick={() => void copyText(url)}>
            <Copy size={14} />{" "}{tr("Copy")}
          </button>
        </div>
      )}
      <p className="muted small">{tr("View only: the buckets and open cards, with labels, dates and checklists. People, comments and files aren't shown. Turning it off stops the link; turning it on again makes a new one.")}</p>
    </>
  );
}

/** The owner opens the board to everyone on the server: it's listed for all, and anyone can join. */
function OpenToEveryone({ board, info, run }: { board: Board; info: Sharing; run: Run }) {
  const all = choicesFor(board, true);
  const first = all.find((c) => c.role === "view" || c.role === "r:viewer")?.role ?? all[all.length - 1]?.role ?? "view";
  return (
    <>
      <h4>
        <Globe size={13} />{" "}{tr("Everyone on this server")}
      </h4>
      <label className="check-row">
        <input
          type="checkbox"
          checked={!!info.open}
          onChange={(e) =>
            void run(
              () => openBoards.set(board.id, e.target.checked ? first : null),
              e.target.checked ? tr("Anyone on this server can join “{title}” now", { title: board.title }) : tr("Not open to everyone any more. People already on it stay."),
            )
          }
        />
        <span>{tr("Anyone on this server can find and join this board")}</span>
      </label>
      {info.open && (
        <div className="row gap open-role">
          <span className="muted small">{tr("People who join:")}</span>
          <LevelPicker board={board} choices={all} value={info.open} onChange={(r) => void run(() => openBoards.set(board.id, r), tr("People who join: {level}", { level: levelName(board, r) }))} label={tr("What people who join can do")} />
        </div>
      )}
      <p className="muted small">{tr("Open boards are listed on everyone's Home page, under Boards on this server. Turning it off keeps the people already on it.")}</p>
    </>
  );
}
