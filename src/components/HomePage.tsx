import { useEffect, useMemo, useState } from "react";
import { addDays } from "date-fns";
import { AlertTriangle, Bot, CalendarClock, CheckCircle2, FileUp, FolderOpen, Globe, LayoutTemplate, Lightbulb, Mail, Plus, Sparkles, Sun, Timer, Users } from "lucide-react";
import { openBoardWindow } from "../windows";
import type { Card } from "../types";
import { useStore } from "../store";
import { boardCategories, byOrder, dueStatus, isLate, PALETTE, prettyDate, toISO, todayISO } from "../utils";
import { ColorPicker, Empty, ProgressIcon } from "./ui";
import { openCardMenu, openContextMenu } from "./ContextMenu";
import { boardMenu } from "./boardMenu";
import { BASIC_START, BLANK_START, BOARD_TEMPLATES, QUICK_STARTS, type BoardTemplate } from "../boardTemplates";
import { answerInvitation, useInvites } from "../invites";
import { FEATURES, featureOn, useFeature } from "../features";
import { isServer, loadData as serverLoadData, OPEN_BOARDS_EVENT, openBoards, type OpenBoard } from "../server";
import { toggleDone } from "../blocked";
import { tipOfTheDay } from "../tips";
import { plural, tr, trx } from "../i18n";

export function HomePage() {
  const ai = useFeature("ai");
  const data = useStore((s) => s.data);
  const { navigate, openCard, createBoard } = useStore.getState();
  const [newTitle, setNewTitle] = useState("");
  const [newColor, setNewColor] = useState<string | null>(PALETTE[6]);
  // A template brings its own color unless one was picked here.
  const [colorPicked, setColorPicked] = useState(false);
  // Every new board starts blank unless a layout is picked for this one.
  const [start, setStart] = useState(BLANK_START);
  const startColor = start === BASIC_START || start === BLANK_START ? newColor ?? undefined : undefined;
  const makeBoard = () => navigate({ page: "board", boardId: createBoard(newTitle.trim(), colorPicked ? newColor ?? undefined : startColor, start) });

  const boards = useMemo(() => Object.values(data.boards).filter((b) => !b.archived).sort(byOrder), [data.boards]);
  const liveCards = useMemo(() => {
    const liveBoards = new Set(boards.map((b) => b.id));
    return Object.values(data.cards).filter(
      (c) => !c.archived && liveBoards.has(c.boardId) && data.lists[c.listId] && !data.lists[c.listId].archived,
    );
  }, [data.cards, data.lists, boards]);

  const me = data.settings.me;
  const today = todayISO();
  const week = toISO(addDays(new Date(), 7));
  const open = liveCards.filter((c) => c.progress !== "completed");
  const sections: { title: string; icon: React.ReactNode; cards: Card[]; tone?: string }[] = [
    { title: tr("Late"), icon: <AlertTriangle size={16} />, cards: open.filter(isLate), tone: "danger" },
    { title: tr("Due today"), icon: <Sun size={16} />, cards: open.filter((c) => c.dueDate === today), tone: "warn" },
    {
      title: tr("Next 7 days"),
      icon: <CalendarClock size={16} />,
      cards: open.filter((c) => c.dueDate && c.dueDate > today && c.dueDate <= week).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!)),
    },
    {
      title: me ? tr("In progress · {me}", { me }) : tr("In progress"),
      icon: <Timer size={16} />,
      cards: open.filter((c) => c.progress === "inProgress" && (!me || c.assignees.length === 0 || c.assignees.includes(me))),
    },
  ];
  const recentDone = liveCards
    .filter((c) => c.progress === "completed" && c.completedAt)
    .sort((a, b) => b.completedAt! - a.completedAt!)
    .slice(0, 8);

  const Row = ({ c }: { c: Card }) => (
    <li className="home-task" onClick={() => openCard(c.id)} onContextMenu={(e) => openCardMenu(e, c.id)}>
      <button
        className="progress-toggle"
        title={c.progress === "completed" ? tr("Mark not complete") : tr("Mark complete")}
        aria-label={`${c.progress === "completed" ? tr("Mark not complete") : tr("Mark complete")}: ${c.title}`}
        onClick={(e) => {
          e.stopPropagation();
          toggleDone(c);
        }}
      >
        <ProgressIcon progress={c.progress} />
      </button>
      <span className="ellipsis grow">{c.title}</span>
      <span className="board-tag" style={{ "--c": data.boards[c.boardId].color } as React.CSSProperties}>
        {data.boards[c.boardId].title}
      </span>
      {c.dueDate && <span className={`due-text due-${dueStatus(c)}`}>{prettyDate(c.dueDate)}</span>}
    </li>
  );

  const categories = boardCategories(boards);
  const tile = (b: (typeof boards)[number]) => {
    const cs = liveCards.filter((c) => c.boardId === b.id);
    const done = cs.filter((c) => c.progress === "completed").length;
    const late = cs.filter(isLate).length;
    return (
      <button
        key={b.id}
        className="board-tile"
        onClick={() => navigate({ page: "board", boardId: b.id })}
        onMouseDown={(e) => e.button === 1 && e.preventDefault()}
        onAuxClick={(e) => e.button === 1 && void openBoardWindow(b.id, b.title)}
        onContextMenu={(e) => openContextMenu(e, () => boardMenu(b))}
        title={tr("Middle-click to open in a new window; right-click for more")}
      >
        <span className="tile-band" style={{ background: b.color }} />
        <span className="tile-title">
          {b.title}
          {(b.members?.length ?? 0) > 1 && <Users size={13} className="shared-icon" aria-label={tr("Shared")} />}
        </span>
        <span className="muted small">
          {trx("{done}/{csCount} done", { done, csCount: cs.length })}{late ? tr(" · {late} late", { late }) : ""}
        </span>
        <span className="progress-bar">
          <span style={{ width: cs.length ? `${(done / cs.length) * 100}%` : 0, background: b.color }} />
        </span>
      </button>
    );
  };
  const hour = new Date().getHours();
  const greet = hour < 12 ? tr("Good morning") : hour < 18 ? tr("Good afternoon") : tr("Good evening");

  return (
    <div className="page home">
      <h1>
        {greet}
        {me ? `, ${me}` : ""}
      </h1>
      <p className="muted">
        {tr("{tasks} across {boards}.", { tasks: open.length === 1 ? tr("1 open task") : tr("{n} open tasks", { n: open.length }), boards: boards.length === 1 ? tr("1 board") : tr("{n} boards", { n: boards.length }) })}
      </p>

      <Invitations />
      <DiscoverFeatures />
      <TipOfTheDay />
      <div className="home-grid">
        {sections.map((s) => (
          <section key={s.title} className={`panel ${s.tone ?? ""}`}>
            <h3>
              {s.icon} {s.title} <span className="count">{s.cards.length}</span>
            </h3>
            {s.cards.length === 0 ? (
              <p className="muted small">{tr("Nothing here.")}</p>
            ) : (
              <ul className="home-list">
                {s.cards.slice(0, 12).map((c) => (
                  <Row key={c.id} c={c} />
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>

      <h2>{tr("Boards")}</h2>
      {categories.map((cat) => (
        <section key={cat}>
          <h3 className="home-category">
            <FolderOpen size={14} /> {cat}
          </h3>
          <div className="board-tiles">{boards.filter((b) => b.category === cat).map(tile)}</div>
        </section>
      ))}
      {categories.length > 0 && (
        <h3 className="home-category">
          <FolderOpen size={14} />{" "}{tr("Other boards")}
        </h3>
      )}
      <div className="board-tiles">
        {boards.filter((b) => !categories.length || !b.category).map(tile)}
        <div className="board-tile new">
          <input
            placeholder={tr("New board name…")}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && newTitle.trim()) makeBoard();
            }}
          />
          <ColorPicker value={newColor} onChange={(c) => (setNewColor(c), setColorPicked(true))} />
          <StartPicker
            start={start}
            ai={ai}
            onChange={(v) => (v === AI_START ? useStore.getState().setOverlay({ aiDialog: { task: "newBoard", request: newTitle.trim() || undefined } }) : setStart(v))}
          />
          <button className="btn primary sm" disabled={!newTitle.trim()} onClick={makeBoard}>
            <Plus size={14} />{" "}{tr("Create board")}
          </button>
          <button className="btn ghost sm" onClick={() => useStore.getState().setOverlay({ templatesOpen: true })}>
            <LayoutTemplate size={14} />{" "}{tr("All templates")}
          </button>
          <button className="btn ghost sm" onClick={() => useStore.getState().setOverlay({ importOpen: true })}>
            <FileUp size={14} />{" "}{tr("Import from Trello or Planner")}
          </button>
          {ai && (
            <button
              className="btn sm ai-start"
              title={tr("Say what the board is for and any AI drafts it: buckets, labels and cards")}
              onClick={() => useStore.getState().setOverlay({ aiDialog: { task: "newBoard", request: newTitle.trim() || undefined } })}
            >
              <Bot size={14} />{" "}{tr("Make it with AI")}
            </button>
          )}
        </div>
      </div>

      <OpenBoards />

      {recentDone.length > 0 && (
        <>
          <h2>
            <CheckCircle2 size={18} />{" "}{tr("Recently completed")}
          </h2>
          <ul className="home-list panel">
            {recentDone.map((c) => (
              <Row key={c.id} c={c} />
            ))}
          </ul>
        </>
      )}
      {boards.length === 0 && <Empty title={tr("No boards yet")}>{tr("Create one above to get started.")}</Empty>}
    </div>
  );
}

/** Zomello Server: boards you've been invited to. */
function Invitations() {
  const invites = useInvites((s) => s.invites);
  if (!isServer || invites.length === 0) return null;
  return (
    <section className="panel invites-panel">
      <h3>
        <Mail size={16} />{" "}{tr("Invitations")}{" "}<span className="count">{invites.length}</span>
      </h3>
      <ul className="home-list">
        {invites.map((i) => (
          <li key={i.id}>
            <span className="grow">
              <b>{i.from}</b>{" "}{tr("invited you to")}{" "}<b>{i.boardTitle}</b>
            </span>
            <button className="btn sm primary" onClick={() => void answerInvitation(i, "accept")}>
              {tr("Accept")}
            </button>
            <button className="btn sm ghost" onClick={() => void answerInvitation(i, "decline")}>
              {tr("Decline")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Zomello Server: boards their owners opened to everyone on the server, that you aren't on yet. */
function OpenBoards() {
  const [list, setList] = useState<OpenBoard[]>([]);
  const mine = useStore((s) => s.data.boards);
  useEffect(() => {
    if (!isServer) return;
    const load = () => void openBoards.list().then(setList).catch(() => {});
    load();
    window.addEventListener(OPEN_BOARDS_EVENT, load);
    return () => window.removeEventListener(OPEN_BOARDS_EVENT, load);
  }, []);
  const shown = list.filter((b) => !mine[b.id]);
  if (!shown.length) return null;
  const level = (b: OpenBoard) => b.roleName ?? ({ member: tr("Can edit"), check: tr("Check off") } as Record<string, string>)[b.role] ?? tr("View only");
  const join = async (b: OpenBoard) => {
    const st = useStore.getState();
    try {
      await openBoards.join(b.id);
      st.reloadFromServer(await serverLoadData());
      st.toast(tr("You joined “{title}”", { title: b.title }));
      if (useStore.getState().data.boards[b.id]) st.navigate({ page: "board", boardId: b.id });
    } catch (e) {
      st.toast(String(e instanceof Error ? e.message : e));
      void openBoards.list().then(setList).catch(() => {});
    }
  };
  return (
    <>
      <h2>
        <Globe size={18} />{" "}{tr("Boards on this server")}
      </h2>
      <p className="muted small">{tr("Their owners opened them to everyone here. Join one and it's with your boards.")}</p>
      <ul className="home-list panel open-boards">
        {shown.map((b) => (
          <li key={b.id}>
            <span className="open-board-color" style={{ background: b.color }} />
            <span className="grow">
              <b>
                {b.icon ? `${b.icon} ` : ""}
                {b.title}
              </b>
              <small className="muted">
                {tr("{owner}'s board", { owner: b.owner })} · {plural(b.people, tr("person"), tr("people"))} · {level(b)}
              </small>
              {b.description && <small className="muted ellipsis">{b.description}</small>}
            </span>
            <button className="btn sm primary" onClick={() => void join(b)}>
              {tr("Join")}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** What this new board starts with (blank, one To do bucket, unless something else is picked). */
/** "Start with" > Plan it with AI: opens Ask AI instead of picking a layout. */
const AI_START = "ai";

function StartPicker({ start, onChange, ai }: { start: string; onChange: (start: string) => void; ai: boolean }) {
  const mine = useStore((s) => s.data.boardTemplates);
  const byId = (id: string) => BOARD_TEMPLATES.find((t) => t.id === id)!;
  const others = BOARD_TEMPLATES.filter((t) => !QUICK_STARTS.includes(t.id));
  const option = (t: BoardTemplate) => (
    <option key={t.id} value={t.id}>
      {t.icon} {t.name}
    </option>
  );
  return (
    <label className="start-picker">
      <span className="muted">{tr("Start with")}</span>
      <select value={start} onChange={(e) => onChange(e.target.value)}>
        <option value={BLANK_START}>{tr("Blank (one To do bucket)")}</option>
        <option value={BASIC_START}>{tr("To do, In progress, Done")}</option>
        {ai && <option value={AI_START}>{tr("🤖 Plan it with AI…")}</option>}
        {QUICK_STARTS.map((id) => option(byId(id)))}
        <optgroup label={tr("More")}>{others.map(option)}</optgroup>
        {mine.length > 0 && <optgroup label={tr("Your templates")}>{mine.map(option)}</optgroup>}
      </select>
    </label>
  );
}

const DISCOVER_AFTER = 7 * 24 * 3600 * 1000;

/**
 * A week after someone starts with a simpler setup: the feature groups they don't have yet, each a click
 * away, once. Not now puts it away for good (Settings > Features has them all any time).
 */
function DiscoverFeatures() {
  const settings = useStore((s) => s.data.settings);
  const off = FEATURES.filter((f) => f.id !== "sprints" && !featureOn(settings, f.id));
  const since = settings.onboardedAt;
  if (!off.length || !since || Date.now() - since < DISCOVER_AFTER || settings.hiddenIntros?.includes("discover")) return null;
  const st = useStore.getState();
  const hide = () => st.updateSettings({ hiddenIntros: [...new Set([...(settings.hiddenIntros ?? []), "discover"])] });
  return (
    <section className="panel discover">
      <div className="row between">
        <h3>
          <Sparkles size={16} />{" "}{tr("There's more when you want it")}
        </h3>
        <button className="btn sm ghost" onClick={hide}>
          {tr("Not now")}
        </button>
      </div>
      <p className="muted small">{tr("You started with a simpler Zomello. These are switched off; turn any of them on here or in Settings > Features.")}</p>
      <ul className="discover-list">
        {off.map((f) => (
          <li key={f.id}>
            <span className="grow">
              <b>{f.name}</b> <span className="muted small">{f.what}</span>
            </span>
            <button
              className="btn sm"
              onClick={() => {
                st.updateSettings({ features: { ...settings.features, [f.id]: true } });
                st.toast(tr("{name} is on. Settings > Features turns it off again.", { name: f.name }), { key: "discover" });
              }}
            >
              {tr("Turn on")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One "Did you know?" a day, for features that are on but easy to miss (tips.ts). */
function TipOfTheDay() {
  const settings = useStore((s) => s.data.settings);
  const [skip, setSkip] = useState(0);
  if (settings.hiddenIntros?.includes("tips")) return null;
  const tip = tipOfTheDay(settings, skip);
  if (!tip) return null;
  const st = useStore.getState();
  return (
    <section className="panel tip-of-day" aria-live="polite">
      <Lightbulb size={16} className="tip-icon" />
      <p className="grow">
        <b>{tr("Did you know?")}</b>{" "}{tip.text}
      </p>
      <div className="row gap-sm wrap tip-actions">
        {tip.show && (
          <button className="btn sm" onClick={tip.show.run}>
            {tip.show.label}
          </button>
        )}
        <button className="btn sm ghost" onClick={() => setSkip((n) => n + 1)}>
          {tr("Next tip")}
        </button>
        <button
          className="btn sm ghost"
          onClick={() => {
            st.updateSettings({ hiddenIntros: [...new Set([...(settings.hiddenIntros ?? []), "tips"])] });
            st.toast(tr("No more tips on Home. They're all in Help."), { key: "tips" });
          }}
        >
          {tr("No more tips")}
        </button>
      </div>
    </section>
  );
}
