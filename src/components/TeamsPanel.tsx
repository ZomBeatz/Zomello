import { useEffect, useState } from "react";
import { LogOut, Plus, Trash2, UserMinus, UserPlus, UsersRound } from "lucide-react";
import { directory, me, teams, TEAMS_EVENT, type DirectoryUser, type Team } from "../server";
import { ask, InlineEdit } from "./ui";
import { Face } from "./Profile";
import { plural, tr } from "../i18n";

type Run = (fn: () => Promise<unknown>, ok?: string) => Promise<void>;
const message = (e: unknown) => String(e instanceof Error ? e.message : e);

/** Zomello Server, Settings > Teams: the teams you're in (an admin: all of them), and making new ones. */
export function TeamsPanel() {
  const [list, setList] = useState<Team[] | null>(null);
  const [people, setPeople] = useState<DirectoryUser[]>([]);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const load = () =>
    teams
      .list()
      .then(setList)
      .catch((e) => setMsg({ text: message(e), error: true }));
  useEffect(() => {
    void load();
    void directory().then(setPeople).catch(() => {});
    const changed = () => void load();
    window.addEventListener(TEAMS_EVENT, changed);
    return () => window.removeEventListener(TEAMS_EVENT, changed);
  }, []);
  const run: Run = async (fn, ok) => {
    try {
      await fn();
      setMsg(ok ? { text: ok } : null);
    } catch (e) {
      setMsg({ text: message(e), error: true });
    }
    await load();
  };

  return (
    <section className="panel" id="set-teams">
      <h3>
        <UsersRound size={15} />{" "}{tr("Teams")}
      </h3>
      <p className="muted small">
        {tr("Share a board with a team (in the board's Share window) and everyone in it is on the board. People who join the team get its boards; people who leave lose them.")}
      </p>
      <form
        className="share-invite"
        onSubmit={(e) => {
          e.preventDefault();
          const n = name.trim();
          if (n) void run(() => teams.create(n), tr("“{name}” is ready. Add people to it below.", { name: n })).then(() => setName(""));
        }}
      >
        <input placeholder={tr("New team name")} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn primary" disabled={!name.trim()}>
          <Plus size={14} />{" "}{tr("Make a team")}
        </button>
      </form>
      {msg && <p className={`small ${msg.error ? "danger-text" : "ok-text"}`}>{msg.text}</p>}
      {list?.length === 0 && <p className="muted small">{tr("You're not in a team yet.")}</p>}
      {list?.map((t) => <TeamCard key={t.id} team={t} people={people} run={run} />)}
    </section>
  );
}

function TeamCard({ team, people, run }: { team: Team; people: DirectoryUser[]; run: Run }) {
  const [username, setUsername] = useState("");
  const managers = team.people.filter((p) => p.manager).length;
  const listId = `team-people-${team.id}`;
  const leave = async () => {
    const last = team.people.length === 1;
    const text = last
      ? tr("You're the last one in “{team}”. Leaving deletes the team, and its boards lose the people who were there only through it.", { team: team.name })
      : tr("Leave “{team}”? You lose the team's boards, unless you were added to them yourself.", { team: team.name });
    if (await ask(text, { okText: last ? tr("Leave and delete") : tr("Leave team"), danger: true })) await run(() => teams.removePerson(team.id, me!.id), tr("You left “{team}”", { team: team.name }));
  };
  return (
    <div className="team">
      <div className="team-head">
        <span className="team-icon" aria-hidden>
          <UsersRound size={15} />
        </span>
        {team.manage ? (
          <InlineEdit className="team-name" value={team.name} onSave={(n) => void run(() => teams.rename(team.id, n))} />
        ) : (
          <b className="team-name">{team.name}</b>
        )}
        <span className="muted small">{plural(team.people.length, tr("person"), tr("people"))}</span>
        <span className="grow" />
        {team.mine && (
          <button className="btn sm ghost" onClick={() => void leave()}>
            <LogOut size={13} />{" "}{tr("Leave")}
          </button>
        )}
        {team.manage && (
          <button
            className="icon-btn"
            title={tr("Delete the team")}
            aria-label={tr("Delete the team {team}", { team: team.name })}
            onClick={async () => {
              if (await ask(tr("Delete the team “{team}”? Its boards stay, but people who were on them only through the team lose them.", { team: team.name }), { okText: tr("Delete team"), danger: true }))
                void run(() => teams.remove(team.id), tr("Deleted the team “{team}”", { team: team.name }));
            }}
          >
            <Trash2 size={15} />
          </button>
        )}
      </div>
      <ul className="share-list">
        {team.people.map((p) => (
          <li key={p.userId}>
            <Face name={p.displayName} size={24} />
            <span className="grow">
              {p.displayName} <span className="muted small">@{p.username}</span>
              {p.userId === me?.id && <span className="muted small">{" "}{tr("(you)")}</span>}
            </span>
            {team.manage ? (
              <label className="check-row small" title={tr("Managers add and remove people, and can rename or delete the team")}>
                <input
                  type="checkbox"
                  checked={p.manager}
                  // A team always has a manager.
                  disabled={p.manager && managers === 1}
                  onChange={(e) => void run(() => teams.setManager(team.id, p.userId, e.target.checked))}
                />
                {tr("Manager")}
              </label>
            ) : (
              p.manager && <span className="chip small">{tr("Manager")}</span>
            )}
            {team.manage && p.userId !== me?.id && (
              <button
                className="icon-btn"
                title={tr("Take {name} off the team", { name: p.displayName })}
                aria-label={tr("Take {name} off the team", { name: p.displayName })}
                onClick={async () => {
                  if (await ask(tr("Take {name} off “{team}”? They lose the team's boards, unless they were added to them themselves.", { name: p.displayName, team: team.name }), { okText: tr("Take off"), danger: true }))
                    void run(() => teams.removePerson(team.id, p.userId), tr("{name} is off the team", { name: p.displayName }));
                }}
              >
                <UserMinus size={15} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {team.manage && (
        <form
          className="share-invite"
          onSubmit={(e) => {
            e.preventDefault();
            const u = username.trim();
            if (u) void run(() => teams.addPerson(team.id, u), tr("Added {name}. They have the team's boards now.", { name: people.find((p) => p.username === u.toLowerCase())?.displayName ?? u })).then(() => setUsername(""));
          }}
        >
          <input list={listId} placeholder={tr("Username to add")} autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} />
          <datalist id={listId}>
            {people
              .filter((p) => !team.people.some((x) => x.userId === p.id))
              .map((p) => (
                <option key={p.id} value={p.username}>
                  {p.displayName}
                </option>
              ))}
          </datalist>
          <button className="btn" disabled={!username.trim()}>
            <UserPlus size={14} />{" "}{tr("Add")}
          </button>
        </form>
      )}
      <p className="muted small">
        {team.boards.length
          ? tr("Its boards: {boards}", { boards: team.boards.map((b) => b.title).join(", ") })
          : tr("No boards yet. Share one with the team from the board's Share window.")}
      </p>
    </div>
  );
}
