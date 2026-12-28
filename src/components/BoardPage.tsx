import { useShallow } from "zustand/react/shallow";
import { boardPeople } from "../assign";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { exportBoard } from "../boardFile";
import { isMobileApp } from "../storage";
import { archiveBoard, deleteBoard as deleteBoardAction } from "../actions";
import { isServer, leaveBoard, myLevel, ownsBoard } from "../server";
import { openSaveTemplate } from "./SaveTemplateDialog";
import { openPeopleAccess } from "./PeopleAccess";
import { Archive, BarChart3, Bookmark, CalendarDays, Copy, Filter as FilterIcon, GitFork, GanttChart, Kanban, MoreHorizontal, AppWindow, Bot, ClipboardCopy, LayoutTemplate, Palette, Plus, Rows3, Search, Star, Tag, Trash2, Users, LogOut, ArrowRightLeft, CircleDot, Flag, Sun, X, FileDown, ClipboardPaste, Zap, ZapOff, SlidersHorizontal, AlertTriangle, CalendarClock, ListChecks, Lock, MessagesSquare, ClipboardList, Megaphone } from "lucide-react";
import type { Board, Card, DueFilter, FieldDef, FieldValue, Filter, GroupBy, ID, Settings, ViewMode } from "../types";
import { useBoardUi, useStore } from "../store";
import { addDays, nextMonday, parseISO } from "date-fns";
import { plural as pluralWord, byOrder, emptyFilter, filterChoiceCount, filterIsActive, isLate, matchesFilter, todayISO, PALETTE, priorityList, PROGRESS, relatedSet, toISO, uid } from "../utils";
import { ask, Avatar, ColorPicker, InlineEdit, MenuItem, Popover } from "./ui";
import { KanbanView } from "./views/KanbanView";
import { cardsOnScreen } from "./CardTile";
import { useIsPhone } from "../mobile";
import { useDuo } from "../duo";
import { BucketPicker, LabelPicker } from "./pickers";
import { featureOn, useFeature, viewShown } from "../features";
import { activeSprint } from "../sprints";
import { isMine, useSocial } from "../social";
import { SprintBar } from "./SprintBar";
import { BoardNotice, noticeMenu } from "./BoardNotice";
import { ListView } from "./views/ListView";
import { TimelineView } from "./views/TimelineView";
import { copyText } from "../clipboard";
import { parseReply, workOrder } from "../ai";
import { copyCardsTo, moveCardsTo, parsePastedCards, pasteHeld } from "../cardClipboard";
import { isBoardWindow, openBoardWindow } from "../windows";
import { boardBackground } from "./BoardCustomize";
import { okToComplete } from "../blocked";
import { openRequestForm } from "../requestFormFocus";
import { tr, trx, format } from "../i18n";
import { Lazy, lazyPart } from "../lazyPart";

// Loaded the first time they're opened.
const CalendarView = lazyPart(() => import("./views/CalendarView"), "CalendarView");
const ChartsView = lazyPart(() => import("./views/ChartsView"), "ChartsView");
const ChatPanel = lazyPart(() => import("./ChatPanel"), "ChatPanel");

const VIEWS: { id: ViewMode; name: string; icon: React.ReactNode }[] = [
  { id: "board", name: tr("Board"), icon: <Kanban size={15} /> },
  { id: "list", name: tr("List"), icon: <Rows3 size={15} /> },
  { id: "calendar", name: tr("Calendar"), icon: <CalendarDays size={15} /> },
  { id: "timeline", name: tr("Timeline"), icon: <GanttChart size={15} /> },
  { id: "charts", name: tr("Charts"), icon: <BarChart3 size={15} /> },
];
const GROUPS: { id: GroupBy; name: string }[] = [
  { id: "bucket", name: tr("Bucket") },
  { id: "progress", name: tr("Progress") },
  { id: "priority", name: tr("Priority") },
  { id: "assignee", name: tr("Assigned to") },
  { id: "label", name: tr("Label") },
  { id: "due", name: tr("Due date") },
];

const hasChat = (b: Board, features?: Settings["features"]) => !!b.chat && !!b.mine && b.mine.chat !== "none" && featureOn({ features }, "chat");

export function BoardPage({ boardId }: { boardId: ID }) {
  const board = useStore((s) => s.data.boards[boardId]);
  const allLists = useStore((s) => s.data.lists);
  const allCards = useStore((s) => s.data.cards);
  const people = useStore(useShallow((s) => boardPeople(s.data, boardId)));
  const features = useStore((s) => s.data.settings.features);
  const ui = useBoardUi(boardId);
  const chatOpen = useSocial((s) => s.chatOpen);
  const selecting = useStore((s) => s.selecting);
  const selectedCount = useStore((s) => s.selected.length);

  // Pasting copied cards anywhere on the board (not into a text box) offers to add them.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable='true']")) return;
      const st = useStore.getState();
      if (st.openCardId || st.pasteCards) return;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      // An AI's answer with changes (or a new board) opens Ask AI, ready to apply.
      if (/"(updates|board)"\s*:/.test(text) && /```|^\s*\{/.test(text)) {
        try {
          const r = parseReply(text);
          if (r.updates?.length || r.board) {
            e.preventDefault();
            return st.setOverlay({ aiDialog: { task: r.board ? "newBoard" : "tidy", boardId, reply: text } });
          }
        } catch {
          /* not an answer after all */
        }
      }
      // Cards copied or cut in Zomello land straight in: the bucket under the mouse, else the first one.
      const over = (document.querySelector(".column:hover") as HTMLElement | null)?.dataset.listId;
      const target = (over && st.data.lists[over]?.boardId === boardId ? over : undefined) ??
        Object.values(st.data.lists).filter((l) => l.boardId === boardId && !l.archived).sort(byOrder)[0]?.id;
      if (target) {
        const n = pasteHeld(text, target);
        if (n !== null) {
          e.preventDefault();
          return st.toast(tr("Pasted {count} into {bucket}", { count: pluralWord(n, "card"), bucket: st.data.lists[target].title }), { undo: true });
        }
      }
      try {
        if (!parsePastedCards(text).length) return;
      } catch {
        return;
      }
      e.preventDefault();
      st.setOverlay({ pasteCards: { boardId, text } });
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [boardId]);

  const lists = useMemo(
    () => Object.values(allLists).filter((l) => l.boardId === boardId && !l.archived).sort(byOrder),
    [allLists, boardId],
  );
  const cards = useMemo(() => {
    const live = new Set(lists.map((l) => l.id));
    const related = ui.filter.relatedTo ? relatedSet(ui.filter.relatedTo, allCards, ui.filter.relatedDeep) : null;
    return Object.values(allCards).filter(
      (c) =>
        c.boardId === boardId && !c.archived && live.has(c.listId) && matchesFilter(c, ui.filter, allCards) && (!related || related.has(c.id)),
    );
  }, [allCards, lists, boardId, ui.filter]);

  if (!board) return null;
  const picking = selecting || selectedCount > 0;
  // A view whose feature group is off (Settings > Features) falls back to the board.
  const view = viewShown({ features }, ui.view) ? ui.view : "board";
  // iPhone Duo: what's in this row is beside the board's name (BoardTopButtons), the views in its bar (ThumbButtons).
  const duo = useDuo();
  const merged = useIsPhone() && !!duo;
  const shownUi = view === ui.view ? ui : { ...ui, view };

  return (
    <div
      className={`board-page ${board.background.type !== "none" ? "has-bg" : ""} cols-${board.display.columnWidth} ${picking ? "picking" : ""}`}
      style={{ "--board": board.color, "--board-bg": boardBackground(board) } as React.CSSProperties}
    >
      {!merged && <BoardHeader board={board} view={view} tabs={duo !== "sideways"} />}
      <Toolbar board={board} ui={shownUi} people={people} count={cards.length} />
      {(featureOn({ features }, "sprints") || activeSprint(board)) && <SprintBar board={board} />}
      <BoardNotice board={board} />
      <div className="board-split">
      <div className="board-stage">
      {board.background.type !== "none" && (
        <div
          className="board-bg"
          aria-hidden="true"
          style={{
            filter: board.backgroundFx.blur ? `blur(${board.backgroundFx.blur}px)` : undefined,
            // Blurring softens the edges; scale up slightly so they stay off-screen.
            transform: board.backgroundFx.blur ? `scale(${1 + board.backgroundFx.blur / 200})` : undefined,
            "--dim": board.backgroundFx.dim / 100,
          } as React.CSSProperties}
        />
      )}
      <div
        className="board-content"
        onClick={(e) => {
          // A click on empty board space ends picking cards.
          const t = e.target as Element;
          if (useStore.getState().selected.length && !useStore.getState().selecting && !t.closest(".card-tile, button, a, input, select, textarea, label, [contenteditable], .popover, .ctx-menu, .modal"))
            useStore.getState().clearSelected();
        }}
      >
        {view === "board" && <KanbanView board={board} lists={lists} cards={cards} groupBy={ui.groupBy} />}
        {view === "list" && <ListView board={board} lists={lists} cards={cards} />}
        {view === "calendar" && <Lazy><CalendarView board={board} lists={lists} cards={cards} /></Lazy>}
        {view === "timeline" && <TimelineView lists={lists} cards={cards} />}
        {view === "charts" && <Lazy><ChartsView board={board} lists={lists} cards={cards} people={people} /></Lazy>}
      </div>
      </div>
      {chatOpen && hasChat(board, features) && <Lazy><ChatPanel key={board.id} board={board} /></Lazy>}
      </div>
      <SelectingHead />
      <SelectionBar boardId={boardId} />
    </div>
  );
}

function ChatTab({ boardId, className = "" }: { boardId: ID; className?: string }) {
  const open = useSocial((s) => s.chatOpen);
  const unread = useSocial((s) => s.unread[boardId] ?? 0);
  return (
    <button className={`${className} ${open ? "active" : ""}`} aria-pressed={open} aria-label={tr("Chat")} title={tr("Chat")} onClick={() => useSocial.setState({ chatOpen: !open })}>
      <MessagesSquare size={15} />
      <span className="tab-label">{tr("Chat")}</span>
      {unread > 0 && !open && <span className="unread">{unread > 99 ? "99+" : unread}</span>}
    </button>
  );
}

/**
 * Keeps the board's top row on the screen: when everything with its name doesn't fit (many people on the board, more
 * tabs, a language with longer words), the other views go down to their icons, then the buttons too, and last it takes a second row. Measured, because how much there is
 * differs per board; the stylesheet does the same below a fixed width.
 */
function useFittingHeader() {
  const ref = useRef<HTMLElement>(null);
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    delete el.dataset.tight;
    const wrap = el.querySelector<HTMLElement>(".board-title-wrap");
    const title = wrap?.querySelector<HTMLElement>(".board-title");
    // The board's name counts too: shorten the buttons before it's down to a few letters.
    const squeezed = () => !!wrap && !!title && wrap.clientWidth > 0 && wrap.clientWidth < 180 && title.scrollWidth > title.clientWidth + 1;
    const over = () => el.scrollWidth > el.clientWidth + 1;
    if (squeezed() || over()) el.dataset.tight = "views";
    if (squeezed() || over()) el.dataset.tight = "views buttons";
    if (over()) el.dataset.tight = "views buttons wrap";
  };
  useLayoutEffect(fit);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    // The unread count on Chat, and the font arriving, change its width without a new render here.
    const tabs = el.querySelector(".view-tabs");
    if (tabs) ro.observe(tabs);
    return () => ro.disconnect();
  }, []);
  return ref;
}

function BoardHeader({ board, view, tabs }: { board: Board; view: ViewMode; tabs: boolean }) {
  const header = useFittingHeader();
  const features = useStore((s) => s.data.settings.features);
  const ai = featureOn({ features }, "ai");
  const { updateBoard } = useStore.getState();
  return (
    <header className="board-header" ref={header}>
      {board.icon ? <span className="board-icon">{board.icon}</span> : <span className="board-swatch" style={{ background: board.color }} />}
      <span className="board-title-wrap" title={board.title}>
        <InlineEdit className="board-title" value={board.title} onSave={(title) => updateBoard(board.id, { title })} />
      </span>
      <AccessChip board={board} />
      <BoardPeople board={board} />
      <StarButton board={board} />
      {tabs && <ViewTabs board={board} view={view} />}
      <div className="grow" />
      {/* iPhone Duo (no tabs here): labels, AI and colors are in the ⋯ menu. */}
      {tabs && (
        <>
          <LabelManager board={board} />
          {ai && (
            <button
              className="btn ghost sm"
              title={tr("Ask AI to add cards, tidy up or plan")}
              aria-label={tr("Ask AI")}
              onClick={() => {
                const sel = useStore.getState().selected.filter((id) => useStore.getState().data.cards[id]?.boardId === board.id);
                useStore.getState().setOverlay({ aiDialog: sel.length ? { task: "tidy", boardId: board.id, cardIds: sel } : { task: "add", boardId: board.id } });
              }}
            >
              <Bot size={14} /> <span className="btn-label">{tr("Ask AI")}</span>
            </button>
          )}
          <button className="btn ghost sm" title={tr("Customize (B)")} aria-label={tr("Customize")} onClick={() => useStore.getState().setOverlay({ customizeBoardId: board.id })}>
            <Palette size={14} /> <span className="btn-label">{tr("Customize")}</span>
          </button>
        </>
      )}
      <BoardMenu board={board} withLabels={!tabs} />
    </header>
  );
}

/** The board's views and its chat, as tabs. */
function ViewTabs({ board, view }: { board: Board; view: ViewMode }) {
  const features = useStore((s) => s.data.settings.features);
  const { setBoardUi } = useStore.getState();
  return (
    <nav className="view-tabs" aria-label={tr("Board views")}>
      {VIEWS.map((v, i) => viewShown({ features }, v.id) && (
        <button
          key={v.id}
          className={view === v.id ? "active" : ""}
          onClick={() => setBoardUi(board.id, { view: v.id })}
          title={`${v.name} (${i + 1})`}
          aria-label={v.name}
          aria-pressed={view === v.id}
        >
          {v.icon}
          <span className="tab-label">{v.name}</span>
        </button>
      ))}
      {hasChat(board, features) && <ChatTab boardId={board.id} />}
    </nav>
  );
}

/** iPhone Duo: the same views in the bar beside or below the page (ThumbButtons.tsx). */
export function BoardViewButtons({ board }: { board: Board }) {
  const features = useStore((s) => s.data.settings.features);
  const ui = useBoardUi(board.id);
  const view = viewShown({ features }, ui.view) ? ui.view : "board";
  return (
    <>
      {VIEWS.map((v) => viewShown({ features }, v.id) && (
        <button
          key={v.id}
          className={`thumb-view ${view === v.id ? "active" : ""}`}
          onClick={() => useStore.getState().setBoardUi(board.id, { view: v.id })}
          aria-label={v.name}
          aria-pressed={view === v.id}
        >
          {v.icon}
        </button>
      ))}
      {hasChat(board, features) && <ChatTab boardId={board.id} className="thumb-view" />}
      <span className="thumb-line" />
    </>
  );
}

/** iPhone Duo: everything else from the board's top row, beside its name in the top bar. */
export function BoardTopButtons({ board, tabs }: { board: Board; tabs: boolean }) {
  const features = useStore((s) => s.data.settings.features);
  const ui = useBoardUi(board.id);
  return (
    <div className="board-top-buttons">
      <AccessChip board={board} />
      <BoardPeople board={board} />
      <StarButton board={board} />
      {tabs && <ViewTabs board={board} view={viewShown({ features }, ui.view) ? ui.view : "board"} />}
      <BoardMenu board={board} withLabels />
    </div>
  );
}

function StarButton({ board }: { board: Board }) {
  const { updateBoard } = useStore.getState();
  return (
    <button
      className={`icon-btn ${board.starred ? "starred" : ""}`}
      title={board.starred ? tr("Unstar") : tr("Star")}
      onClick={() => updateBoard(board.id, { starred: !board.starred })}
    >
      <Star size={17} fill={board.starred ? "currentColor" : "none"} />
    </button>
  );
}

/** The board's ⋯ menu. `withLabels`: the board's labels are in it too, where there's no Labels button beside it. */
function BoardMenu({ board, withLabels }: { board: Board; withLabels?: boolean }) {
  const features = useStore((s) => s.data.settings.features);
  const ai = featureOn({ features }, "ai");
  const [labels, setLabels] = useState(false);
  const { duplicateBoard, navigate } = useStore.getState();
  return (
    <Popover
      align="right"
      trigger={(_, toggle) => (
        <button className="icon-btn" onClick={() => (setLabels(false), toggle())} title={tr("Board menu")} aria-label={tr("Board menu")}>
          <MoreHorizontal size={18} />
        </button>
      )}
    >
      {(close) => labels ? <LabelEditor board={board} /> : (
        <div className="menu" style={{ width: 250 }}>
          {withLabels && (
            <MenuItem icon={<Tag size={14} />} onClick={() => setLabels(true)}>
              {tr("Labels")}
            </MenuItem>
          )}
          <MenuItem
            icon={<Palette size={14} />}
            onClick={() => {
              close();
              useStore.getState().setOverlay({ customizeBoardId: board.id });
            }}
          >
            {tr("Customize board…")}
          </MenuItem>
          {noticeMenu(board).map((m) => (
            <MenuItem key={m.label} icon={<Megaphone size={14} />} onClick={() => (close(), m.run())}>
              {m.label}
            </MenuItem>
          ))}
          {isServer && (
            <MenuItem
              icon={<Users size={14} />}
              onClick={() => {
                close();
                useStore.getState().setOverlay({ shareBoardId: board.id });
              }}
            >
              {ownsBoard(board) ? tr("Share…") : tr("People on this board…")}
            </MenuItem>
          )}
          {isServer && ownsBoard(board) && (
            <MenuItem
              icon={<ClipboardList size={14} />}
              onClick={() => {
                close();
                openRequestForm(board.id);
              }}
            >
              {tr("Request form…")}
            </MenuItem>
          )}
          <MenuItem icon={<Copy size={14} />} onClick={() => (close(), navigate({ page: "board", boardId: duplicateBoard(board.id) }))}>
            {tr("Duplicate board")}
          </MenuItem>
          {!isBoardWindow && !isMobileApp && (
            <MenuItem
              icon={<AppWindow size={14} />}
              onClick={() => {
                close();
                void openBoardWindow(board.id, board.title);
              }}
            >
              {tr("Open in new window")}
            </MenuItem>
          )}
          {ai && (
            <>
              <MenuItem
                icon={<Bot size={14} />}
                onClick={() => {
                  close();
                  useStore.getState().setOverlay({ aiDialog: { task: "add", boardId: board.id } });
                }}
              >
                {tr("Ask AI…")}
              </MenuItem>
              <MenuItem
                icon={<ClipboardCopy size={14} />}
                onClick={() => {
                  close();
                  const all = Object.values(useStore.getState().data.cards).filter((c) => c.boardId === board.id);
                  copyText(workOrder(board.id, all, tr("{title}: open items", { title: board.title })));
                }}
              >
                {tr("Copy work order (all open cards)")}
              </MenuItem>
            </>
          )}
          <MenuItem
            icon={<ClipboardPaste size={14} />}
            onClick={() => {
              close();
              useStore.getState().setOverlay({ pasteCards: { boardId: board.id } });
            }}
          >
            {tr("Paste cards…")}
          </MenuItem>
          <MenuItem
            icon={<LayoutTemplate size={14} />}
            onClick={() => {
              close();
              navigate({
                page: "board",
                boardId: duplicateBoard(board.id, { title: tr("New {title}", { title: board.title }), withCards: false }),
              });
            }}
          >
            {tr("New board with this layout")}
          </MenuItem>
          <MenuItem
            icon={<LayoutTemplate size={14} />}
            onClick={() => {
              close();
              openSaveTemplate(board.id);
            }}
          >
            {tr("Save as template…")}
          </MenuItem>
          <MenuItem
            icon={<FileDown size={14} />}
            onClick={() => {
              close();
              void exportBoard(board.id);
            }}
          >
            {tr("Save as board file…")}
          </MenuItem>
          {ownsBoard(board) ? (
            <>
              <MenuItem
                icon={<Archive size={14} />}
                onClick={() => {
                  close();
                  archiveBoard(board);
                }}
              >
                {tr("Archive board")}
              </MenuItem>
              <MenuItem
                danger
                icon={<Trash2 size={14} />}
                onClick={() => {
                  close();
                  void deleteBoardAction(board);
                }}
              >
                {tr("Delete board")}
              </MenuItem>
            </>
          ) : (
            <MenuItem
              danger
              icon={<LogOut size={14} />}
              onClick={() => {
                close();
                void leaveBoard(board.id).then(() => useStore.getState().toast(tr("You left “{title}”", { title: board.title })));
              }}
            >
              {tr("Leave board")}
            </MenuItem>
          )}
        </div>
      )}
    </Popover>
  );
}

function LabelManager({ board }: { board: Board }) {
  return (
    <Popover
      align="right"
      trigger={(_, toggle) => (
        <button className="btn ghost sm" onClick={toggle} title={tr("Labels")} aria-label={tr("Labels")}>
          <Tag size={14} /> <span className="btn-label">{tr("Labels")}</span>
        </button>
      )}
    >
      {() => <LabelEditor board={board} />}
    </Popover>
  );
}

function LabelEditor({ board }: { board: Board }) {
  const updateBoard = useStore((s) => s.updateBoard);
  const setLabels = (labels: Board["labels"]) => updateBoard(board.id, { labels });
  return (
    <div className="menu label-manager">
      <span className="menu-heading">{tr("Board labels")}</span>
      {board.labels.map((l) => (
        <div key={l.id} className="label-edit-row">
          <Popover
            trigger={(_, toggle) => <button className="swatch" style={{ background: l.color }} onClick={toggle} aria-label={tr("Color")} title={tr("Color")} />}
          >
            {(close) => (
              <div className="menu">
                <ColorPicker
                  value={l.color}
                  onChange={(color) => {
                    setLabels(board.labels.map((x) => (x.id === l.id ? { ...x, color: color! } : x)));
                    close();
                  }}
                />
              </div>
            )}
          </Popover>
          <input
            value={l.name}
            onChange={(e) => setLabels(board.labels.map((x) => (x.id === l.id ? { ...x, name: e.target.value } : x)))}
          />
          <button
            className="icon-btn tiny"
            title={tr("Delete label")}
            onClick={() => {
              setLabels(board.labels.filter((x) => x.id !== l.id));
              // Strip it from cards too.
              const { data, updateCard } = useStore.getState();
              Object.values(data.cards)
                .filter((c) => c.boardId === board.id && c.labelIds.includes(l.id))
                .forEach((c) => updateCard(c.id, { labelIds: c.labelIds.filter((x) => x !== l.id) }));
            }}
          >
            <X size={13} />
          </button>
        </div>
      ))}
      <button
        className="menu-item"
        onClick={() =>
          setLabels([...board.labels, { id: uid(), name: "", color: PALETTE[board.labels.length % PALETTE.length] }])
        }
      >
        <Plus size={14} /> <span>{tr("Add label")}</span>
      </button>
    </div>
  );
}

function Toolbar({
  board,
  ui,
  people,
  count,
}: {
  board: Board;
  ui: ReturnType<typeof useBoardUi>;
  people: string[];
  count: number;
}) {
  const { setFilter, setBoardUi, saveFilter, deleteSavedFilter } = useStore.getState();
  const phone = useIsPhone();
  const saved = useStore((s) => s.data.savedFilters).filter((f) => f.boardId === board.id);
  const f = ui.filter;
  const relatedTitle = useStore((s) => (f.relatedTo ? s.data.cards[f.relatedTo]?.title : undefined));
  const active = filterIsActive(f);
  const nActive = filterChoiceCount(f);
  const linking = useFeature("linking");
  const fieldsOn = useFeature("fields");
  const notLabels = f.notLabelIds ?? [];
  const fieldWant = f.fields ?? {};
  const toggleField = (id: ID, v: string) => {
    const cur = fieldWant[id] ?? [];
    const next = { ...fieldWant, [id]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] };
    if (!next[id].length) delete next[id];
    setFilter(board.id, { fields: next });
  };
  // Boards that have custom fields, when the group is on (or this filter already uses them).
  const filterFields = board.fields.filter((fd) => fieldsOn || fieldWant[fd.id]?.length);
  const [saveName, setSaveName] = useState("");

  const toggle = <K extends keyof Filter>(key: K, v: Filter[K] extends (infer T)[] ? T : never) => {
    const arr = f[key] as unknown[];
    setFilter(board.id, { [key]: arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v] } as Partial<Filter>);
  };

  return (
    <div className="toolbar">
      <div className="search-box">
        <Search size={15} />
        <input
          placeholder={tr("Filter cards…")} aria-label={tr("Filter cards…")} spellCheck={false}
          value={f.text}
          onChange={(e) => setFilter(board.id, { text: e.target.value })}
        />
        {f.text && (
          <button className="icon-btn tiny" title={tr("Clear")} aria-label={tr("Clear")} onClick={() => setFilter(board.id, { text: "" })}>
            <X size={13} />
          </button>
        )}
      </div>

      <DueChips board={board} due={f.due} />
      {/* Phones have no Ctrl+click: Select starts picking cards with a tap. */}
      {phone && (
        <button className="btn sm ghost" onClick={() => useStore.getState().startSelecting()} title={tr("Pick several cards")}>
          <ListChecks size={14} /> <span className="btn-label">{tr("Select")}</span>
        </button>
      )}

      <Popover
        trigger={(_, t) => (
          <button className={`btn sm ${nActive ? "accent" : "ghost"}`} onClick={t}>
            <FilterIcon size={14} /> <span className="btn-label">{tr("Filter")}</span>{nActive ? ` (${nActive})` : ""}
          </button>
        )}
      >
        {(close) => (
          <div className="menu filter-menu">
            {(saved.length > 0 || active) && (
              <>
                <span className="menu-heading">{tr("Saved filters")}</span>
                {saved.map((s) => (
                  <div key={s.id} className="row">
                    <button
                      className="menu-item grow"
                      onClick={() => {
                        setBoardUi(board.id, { filter: { ...emptyFilter(), ...s.filter } });
                        close();
                      }}
                    >
                      <Bookmark size={14} /> <span>{s.name}</span>
                    </button>
                    <button className="icon-btn tiny" title={tr("Delete this saved filter")} onClick={() => deleteSavedFilter(s.id)}>
                      <X size={13} />
                    </button>
                  </div>
                ))}
                {active && (
                  <form
                    className="row gap-sm pad-sm"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!saveName.trim()) return;
                      saveFilter(board.id, saveName.trim(), f);
                      setSaveName("");
                    }}
                  >
                    <input
                      className="grow"
                      placeholder={tr("Save this filter as…")}
                      value={saveName}
                      onChange={(e) => setSaveName(e.target.value)}
                    />
                    <button className="btn sm" type="submit" disabled={!saveName.trim()}>
                      {tr("Save")}
                    </button>
                  </form>
                )}
              </>
            )}
            <span className="menu-heading">{tr("Due")}</span>
            <div className="seg wrap">
              {(
                [
                  ["any", tr("Any")],
                  ["overdue", tr("Late")],
                  ["today", tr("Today")],
                  ["week", tr("Next 7 days")],
                  ["none", tr("No date")],
                ] as [DueFilter, string][]
              ).map(([id, name]) => (
                <button key={id} className={f.due === id ? "active" : ""} onClick={() => setFilter(board.id, { due: id })}>
                  {name}
                </button>
              ))}
            </div>
            <span className="menu-heading">{tr("Progress")}</span>
            {PROGRESS.map((p) => (
              <label key={p.id} className="menu-item">
                <input type="checkbox" checked={f.progress.includes(p.id)} onChange={() => toggle("progress", p.id)} />
                <span className="dot" style={{ background: p.color }} />
                <span>{p.name}</span>
              </label>
            ))}
            <span className="menu-heading">{tr("Priority")}</span>
            {priorityList(board).map((p) => (
              <label key={p.id} className="menu-item">
                <input type="checkbox" checked={f.priorities.includes(p.id)} onChange={() => toggle("priorities", p.id)} />
                <span className="dot" style={{ background: p.color }} />
                <span>{p.name}</span>
              </label>
            ))}
            {(linking || (f.blocked ?? "any") !== "any") && (
              <>
                <span className="menu-heading">{tr("Blocked")}</span>
                <div className="seg wrap">
                  {(
                    [
                      ["any", tr("Any")],
                      ["blocked", tr("Blocked")],
                      ["notBlocked", tr("Not blocked")],
                    ] as const
                  ).map(([id, name]) => (
                    <button key={id} className={(f.blocked ?? "any") === id ? "active" : ""} onClick={() => setFilter(board.id, { blocked: id })}>
                      {name}
                    </button>
                  ))}
                </div>
              </>
            )}
            <span className="menu-heading">{tr("Labels")}</span>
            <label className="menu-item">
              <input type="checkbox" checked={!!f.noLabels} onChange={(e) => setFilter(board.id, { noLabels: e.target.checked })} />
              <span>{tr("No labels")}</span>
            </label>
            {board.labels.map((l) => {
              const not = notLabels.includes(l.id);
              return (
                <div key={l.id} className="row filter-label-row">
                  <label className="menu-item grow">
                    <input type="checkbox" checked={f.labelIds.includes(l.id)} disabled={not} onChange={() => toggle("labelIds", l.id)} />
                    <span className={`label-pill ${not ? "excluded" : ""}`} style={{ background: l.color }}>
                      {l.name || tr("Unnamed")}
                    </span>
                  </label>
                  <button
                    className={`btn xs ${not ? "accent" : "ghost"}`}
                    title={not ? tr("Stop hiding cards with this label") : tr("Hide cards with this label")}
                    aria-pressed={not}
                    onClick={() =>
                      setFilter(board.id, {
                        notLabelIds: not ? notLabels.filter((x) => x !== l.id) : [...notLabels, l.id],
                        labelIds: f.labelIds.filter((x) => x !== l.id),
                      })
                    }
                  >
                    {tr("Not")}
                  </button>
                </div>
              );
            })}
            <span className="menu-heading">{tr("Assigned to")}</span>
            <label className="menu-item">
              <input type="checkbox" checked={f.assignees.includes("")} onChange={() => toggle("assignees", "")} />
              <span>{tr("Unassigned")}</span>
            </label>
            {people.map((p) => (
              <label key={p} className="menu-item">
                <input type="checkbox" checked={f.assignees.includes(p)} onChange={() => toggle("assignees", p)} />
                <Avatar name={p} size={18} />
                <span>{p}</span>
              </label>
            ))}
            {filterFields.map((fd) => {
              const choices: [string, string][] =
                fd.type === "select"
                  ? fd.options.map((o) => [o.id, o.label || tr("Unnamed")])
                  : fd.type === "checkbox"
                    ? [["yes", tr("Ticked")], ["no", tr("Not ticked")]]
                    : [["set", tr("Filled in")], ["empty", tr("Empty")]];
              return (
                <Fragment key={fd.id}>
                  <span className="menu-heading">{fd.name}</span>
                  {choices.map(([v, name]) => (
                    <label key={v} className="menu-item">
                      <input type="checkbox" checked={!!fieldWant[fd.id]?.includes(v)} onChange={() => toggleField(fd.id, v)} />
                      {fd.type === "select" && <span className="dot" style={{ background: fd.options.find((o) => o.id === v)?.color }} />}
                      <span>{name}</span>
                    </label>
                  ))}
                </Fragment>
              );
            })}
          </div>
        )}
      </Popover>

      {f.relatedTo && (
        <span className="related-chip" title={tr("Showing only this card and the cards related to it")}>
          <GitFork size={13} />
          <span className="ellipsis">{trx("Related to “{n}”", { n: relatedTitle ?? tr("deleted card") })}</span>
          <label className="check-row small" title={tr("Follow the relations all the way (sub-tasks of sub-tasks, etc.)")}>
            <input type="checkbox" checked={f.relatedDeep} onChange={(e) => setFilter(board.id, { relatedDeep: e.target.checked })} />
            {tr("Whole chain")}
          </label>
          <button className="icon-btn tiny" title={tr("Stop filtering by related tasks")} onClick={() => setFilter(board.id, { relatedTo: null, relatedDeep: false })}>
            <X size={12} />
          </button>
        </span>
      )}
      {active && (
        <button className="btn ghost sm" onClick={() => setBoardUi(board.id, { filter: emptyFilter() })}>
          <X size={14} />{" "}{tr("Clear")}
        </button>
      )}
      {active && <span className="muted small">{count === 1 ? tr("1 match") : tr("{count} matches", { count })}</span>}

      <div className="grow" />
      {ui.view === "board" && (
        <label className="group-by">
          <span className="gb-label">{tr("Group by")}</span>
          <select value={ui.groupBy} onChange={(e) => setBoardUi(board.id, { groupBy: e.target.value as GroupBy })}>
            {GROUPS.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

/**
 * On someone else's phone (the computer shares its boards with them): what they can do on this board.
 * The computer keeps only the changes they're allowed, so this says why others don't stick.
 */
function AccessChip({ board }: { board: Board }) {
  const person = useStore((s) => s.data.person);
  const level = person ? board.share?.[person] : isServer ? myLevel(board) : undefined;
  if (!level || level === "edit") return null;
  return (
    <span
      className="access-chip"
      title={
        level === "view"
          ? tr("You can see this board. Changes you make here aren't kept.")
          : level === "check"
            ? tr("You can comment on any card. On cards assigned to you, you can set the status and tick checklist items. Other changes aren't kept.")
            : tr("The board's owner chose what you can do here. Changes you can't make aren't kept.")
      }
    >
      <Lock size={12} /> {level === "view" ? tr("View only") : level === "check" ? tr("Check off") : board.roles?.find((r) => board.members?.some((m) => isMine(m.userId) && m.role === `r:${r.id}`))?.name ?? tr("Limited")}
    </span>
  );
}

/**
 * Who's on a shared board, in the header: their initials, which open the sharing window. On a Zomello Server the
 * owner also gets a Share button. A board nobody else is on shows nothing, so a single person's screen stays the same.
 */
function BoardPeople({ board }: { board: Board }) {
  const person = useStore((s) => s.data.person);
  const names = isServer ? (board.members ?? []).map((m) => m.displayName) : person ? [] : Object.keys(board.share ?? {});
  const shared = isServer ? names.length > 1 : names.length > 0;
  const owner = isServer && ownsBoard(board);
  if (!shared && !owner) return null;
  const open = () => (isServer ? useStore.getState().setOverlay({ shareBoardId: board.id }) : openPeopleAccess(board.id));
  const shown = names.slice(0, 4);
  return (
    <div className="board-people">
      {shared && (
        <button className="board-faces" onClick={open} title={tr("On this board: {names}", { names: names.join(", ") })} aria-label={tr("People on this board: {names}", { names: names.join(", ") })}>
          {shown.map((n) => (
            <Avatar key={n} name={n} size={24} />
          ))}
          {names.length > shown.length && <span className="board-faces-more">+{names.length - shown.length}</span>}
        </button>
      )}
      {owner && (
        <button className="btn ghost sm" onClick={open} title={tr("Invite people and choose what they can do")}>
          <Users size={14} /> <span className="btn-label">{tr("Share")}</span>
        </button>
      )}
    </div>
  );
}

/** "2 late" and "3 due today" next to the filter: what needs doing now, a click away from showing only those cards. */
function DueChips({ board, due }: { board: Board; due: DueFilter }) {
  const cards = useStore((s) => s.data.cards);
  const lists = useStore((s) => s.data.lists);
  const { late, today } = useMemo(() => {
    const t = todayISO();
    let late = 0;
    let today = 0;
    for (const c of Object.values(cards)) {
      if (c.boardId !== board.id || c.archived || c.progress === "completed" || !lists[c.listId] || lists[c.listId].archived) continue;
      if (isLate(c)) late++;
      else if (c.dueDate === t) today++;
    }
    return { late, today };
  }, [cards, lists, board.id]);
  const chip = (kind: "overdue" | "today", n: number, text: string) =>
    (n > 0 || due === kind) && (
      <button
        className={`btn sm due-chip ${kind} ${due === kind ? "on" : ""}`}
        aria-pressed={due === kind}
        title={due === kind ? tr("Show all cards again") : tr("Show only the cards {n}", { n: kind === "today" ? tr("due today") : tr("past their due date") })}
        onClick={() => useStore.getState().setFilter(board.id, { due: due === kind ? "any" : kind })}
      >
        {kind === "overdue" ? <AlertTriangle size={13} /> : <CalendarClock size={13} />} {n} {text}
      </button>
    );
  return (
    <>
      {chip("overdue", late, tr("late"))}
      {chip("today", today, tr("due today"))}
    </>
  );
}

/** One custom field in the selection bar: shows the value the picked cards share (if they do), and sets it on all of them. */
function SelectionField({ field: f, cards, onSet }: { field: FieldDef; cards: Card[]; onSet: (v: FieldValue) => void }) {
  const values = new Set(cards.map((c) => c.fields[f.id] ?? null));
  const shared = values.size === 1 ? [...values][0] : undefined;
  const [text, setText] = useState(shared == null ? "" : String(shared));
  const commit = () => {
    const raw = text.trim();
    onSet(raw === "" ? null : f.type === "number" ? Number(raw) : raw);
  };
  return (
    <label className="menu-item sel-field">
      <span className="grow">{f.name}</span>
      {f.type === "checkbox" ? (
        <select value={shared === undefined ? "" : shared ? "yes" : "no"} onChange={(e) => e.target.value && onSet(e.target.value === "yes")}>
          {shared === undefined && <option value="">{tr("(mixed)")}</option>}
          <option value="yes">{tr("Ticked")}</option>
          <option value="no">{tr("Not ticked")}</option>
        </select>
      ) : f.type === "select" ? (
        <select value={shared === undefined ? "" : (shared ?? "none") as string} onChange={(e) => e.target.value && onSet(e.target.value === "none" ? null : e.target.value)}>
          {shared === undefined && <option value="">{tr("(mixed)")}</option>}
          <option value="none">{tr("None")}</option>
          {f.options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      ) : f.type === "date" ? (
        <input type="date" value={typeof shared === "string" ? shared : ""} onChange={(e) => onSet(e.target.value || null)} />
      ) : (
        <input
          type={f.type === "number" ? "number" : "text"}
          value={text}
          placeholder={shared === undefined ? "(mixed)" : tr("Enter to set")}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && commit()}
          onBlur={() => text !== (shared == null ? "" : String(shared)) && commit()}
        />
      )}
    </label>
  );
}

/** Phones, while picking cards: how many, Select all, and Done, where the phone bar usually is. */
function SelectingHead() {
  const phone = useIsPhone();
  const selecting = useStore((s) => s.selecting);
  const n = useStore((s) => s.selected.length);
  if (!phone || (!selecting && !n)) return null;
  const st = useStore.getState();
  return (
    <div className="selecting-head" role="toolbar" aria-label={tr("Picking cards")}>
      <button className="icon-btn" aria-label={tr("Done")} title={tr("Done")} onClick={() => st.clearSelected()}>
        <X size={18} />
      </button>
      <b>{n ? tr("{n} selected", { n }) : tr("Tap cards to select")}</b>
      <button className="btn sm ghost" onClick={() => st.selectCards(cardsOnScreen())}>
        {tr("Select all")}
      </button>
      <button className="btn sm primary" onClick={() => st.clearSelected()}>
        {tr("Done")}
      </button>
    </div>
  );
}

/** Shown while cards are picked (Ctrl+click, Select on a phone, or Select on a card's menu): changes for all of them at once. */
function SelectionBar({ boardId }: { boardId: ID }) {
  const selected = useStore((s) => s.selected);
  const cards = useStore((s) => s.data.cards);
  const board = useStore((s) => s.data.boards[boardId]);
  const ai = useFeature("ai");
  const automation = useFeature("automation");
  const fieldsOn = useFeature("fields");
  const { setOverlay, clearSelected, updateCard, toast } = useStore.getState();
  const picked = selected.map((id) => cards[id]).filter(Boolean);
  if (!picked.length || !board) return null;
  const n = picked.length;
  const plural = pluralWord(n, "card");
  const each = (patch: (c: Card) => Partial<Card> | null, done: string) => {
    let changed = 0;
    for (const c of picked) {
      const p = patch(c);
      if (p) (updateCard(c.id, p), changed++);
    }
    toast(changed ? `${done} ${pluralWord(changed, "card")}` : tr("Nothing to change"), { undo: changed > 0 });
  };
  // Labels (and people) on every picked card show as ticked; ticking adds to all, unticking removes from all.
  const shared = board.labels.filter((l) => picked.every((c) => c.labelIds.includes(l.id))).map((l) => l.id);
  const people = boardPeople(useStore.getState().data, boardId);
  const today = new Date();
  const due = (d: Date | null) => each(() => ({ dueDate: d ? toISO(d) : null }), d ? tr("Due {format}:", { format: format(d, "EEE MMM d") }) : tr("Removed the due date from"));
  // Pushes every date on a card back (start, due), keeping how long it runs; cards with no dates stay as they are.
  const later = (days: number) =>
    each(
      (c) =>
        c.dueDate || c.startDate
          ? {
              dueDate: c.dueDate && toISO(addDays(parseISO(c.dueDate), days)),
              startDate: c.startDate && toISO(addDays(parseISO(c.startDate), days)),
            }
          : null,
      tr("Moved {n} later:", { n: days === 1 ? tr("a day") : tr("a week") }),
    );
  return (
    <div className="selection-bar" role="toolbar" aria-label={tr("Selected cards")}>
      <span className="sel-count">{trx("{n} selected", { n })}</span>
      <Popover trigger={(_, t) => <button className="btn sm" onClick={t}><CircleDot size={14} />{" "}{tr("Progress")}</button>}>
        {(close) => (
          <div className="menu">
            {PROGRESS.map((p) => (
              <MenuItem key={p.id} icon={<span className="dot" style={{ background: p.color }} />} onClick={async () => {
                  close();
                  if (p.id === "completed" && !(await okToComplete(picked.map((c) => c.id)))) return;
                  each(() => ({ progress: p.id }), tr("Set to {name}:", { name: p.name }));
                }}>
                {p.name}
              </MenuItem>
            ))}
          </div>
        )}
      </Popover>
      <Popover trigger={(_, t) => <button className="btn sm" onClick={t}><Flag size={14} />{" "}{tr("Priority")}</button>}>
        {(close) => (
          <div className="menu">
            {priorityList(board).map((p) => (
              <MenuItem key={p.id} icon={<span className="dot" style={{ background: p.color }} />} onClick={() => (each(() => ({ priority: p.id }), tr("Set to {name}:", { name: p.name })), close())}>
                {p.name}
              </MenuItem>
            ))}
          </div>
        )}
      </Popover>
      <Popover trigger={(_, t) => <button className="btn sm" onClick={t}><Tag size={14} />{" "}{tr("Labels")}</button>}>
        {() => (
          <LabelPicker
            board={board}
            selected={shared}
            onToggle={(id, on) =>
              each(
                (c) => (on ? (c.labelIds.includes(id) ? null : { labelIds: [...c.labelIds, id] }) : c.labelIds.includes(id) ? { labelIds: c.labelIds.filter((x) => x !== id) } : null),
                on ? tr("Labeled") : tr("Unlabeled"),
              )
            }
          />
        )}
      </Popover>
      <Popover trigger={(_, t) => <button className="btn sm" onClick={t}><CalendarDays size={14} />{" "}{tr("Dates")}</button>}>
        {(close) => (
          <div className="menu">
            <MenuItem onClick={() => (due(today), close())}>{tr("Due today")}</MenuItem>
            <MenuItem onClick={() => (due(addDays(today, 1)), close())}>{tr("Due tomorrow")}</MenuItem>
            <MenuItem onClick={() => (due(nextMonday(today)), close())}>{tr("Due next Monday")}</MenuItem>
            <label className="menu-item">
              <span>{tr("Due on")}</span>
              <input type="date" className="sel-date" onChange={(e) => e.target.value && (due(parseISO(e.target.value)), close())} />
            </label>
            <div className="menu-sep" />
            <MenuItem onClick={() => (later(1), close())}>{tr("A day later")}</MenuItem>
            <MenuItem onClick={() => (later(7), close())}>{tr("A week later")}</MenuItem>
            <div className="menu-sep" />
            <MenuItem onClick={() => (due(null), close())}>{tr("Remove due date")}</MenuItem>
          </div>
        )}
      </Popover>
      {people.length > 0 && (
        <Popover trigger={(_, t) => <button className="btn sm" onClick={t}><Users size={14} />{" "}{tr("People")}</button>}>
          {() => (
            <div className="menu">
              {people.map((p) => {
                const all = picked.every((c) => c.assignees.includes(p));
                return (
                  <label key={p} className="menu-item">
                    <input
                      type="checkbox"
                      checked={all}
                      onChange={() =>
                        each(
                          (c) => (all ? { assignees: c.assignees.filter((x) => x !== p) } : c.assignees.includes(p) ? null : { assignees: [...c.assignees, p] }),
                          all ? tr("Unassigned {p} from", { p }) : tr("Assigned {p} to", { p }),
                        )
                      }
                    />
                    <Avatar name={p} size={18} />
                    <span>{p}</span>
                  </label>
                );
              })}
            </div>
          )}
        </Popover>
      )}
      {(fieldsOn || board.fields.some((f) => picked.some((c) => c.fields[f.id] != null))) && board.fields.length > 0 && (
        <Popover trigger={(_, t) => <button className="btn sm" onClick={t}><SlidersHorizontal size={14} />{" "}{tr("Fields")}</button>}>
          {() => (
            <div className="menu sel-fields">
              {board.fields.map((f) => (
                <SelectionField
                  key={f.id}
                  field={f}
                  cards={picked}
                  onSet={(v) => each((c) => ((c.fields[f.id] ?? null) === v ? null : { fields: { ...c.fields, [f.id]: v } }), tr("Set {name} on", { name: f.name }))}
                />
              ))}
            </div>
          )}
        </Popover>
      )}
      <Popover trigger={(_, t) => <button className="btn sm" onClick={t}><ArrowRightLeft size={14} />{" "}{tr("Move")}</button>}>
        {(close) => (
          <BucketPicker
            defaultBoardId={boardId}
            defaultListId={picked[0].listId}
            action={tr("Move {plural}", { plural })}
            onPick={(listId) => {
              const to = useStore.getState().data.lists[listId];
              moveCardsTo(picked.map((c) => c.id), to.boardId, listId);
              toast(tr("Moved {plural} to {title}", { plural, title: to.title }), { undo: true });
              close();
              clearSelected();
            }}
          />
        )}
      </Popover>
      <Popover trigger={(_, t) => <button className="btn sm" onClick={t}><Copy size={14} />{" "}{tr("Copy to")}</button>}>
        {(close) => (
          <BucketPicker
            defaultBoardId={boardId}
            defaultListId={picked[0].listId}
            action={tr("Copy {plural}", { plural })}
            onPick={(listId) => {
              const st = useStore.getState();
              const to = st.data.lists[listId];
              const copies = copyCardsTo(picked.map((c) => c.id), to.boardId, listId);
              toast(tr("Copied {plural} to {title}", { plural, title: to.title }), { undo: true });
              close();
              // The copies are picked now when they're on this board, so they can be changed straight away.
              clearSelected();
              if (to.boardId === boardId) st.selectCards(copies);
            }}
          />
        )}
      </Popover>
      <button
        className="btn sm"
        onClick={() => {
          each(() => ({ archived: true }), tr("Archived"));
          clearSelected();
        }}
      >
        <Archive size={14} />{" "}{tr("Archive")}
      </button>
      <button
        className="btn sm danger"
        onClick={async () => {
          if (!(await ask(tr("Delete {plural}? You can undo this right after.", { plural }), { okText: "Delete", danger: true }))) return;
          for (const c of picked) useStore.getState().deleteCard(c.id);
          toast(tr("Deleted {plural}", { plural }), { undo: true });
          clearSelected();
        }}
      >
        <Trash2 size={14} />{" "}{tr("Delete")}
      </button>
      <Popover align="right" trigger={(_, t) => <button className="icon-btn" title={tr("More")} aria-label={tr("More")} onClick={t}><MoreHorizontal size={15} /></button>}>
        {(close) => (
          <div className="menu">
            <MenuItem icon={<Sun size={14} />} onClick={() => (each(() => ({ myDay: toISO(today) }), tr("Added to My Day:")), close())}>
              {tr("Add to My Day")}
            </MenuItem>
            {(automation || picked.some((c) => c.skipRules)) &&
              (picked.every((c) => c.skipRules) ? (
                <MenuItem icon={<Zap size={14} />} onClick={() => (each(() => ({ skipRules: undefined }), tr("Bucket rules apply again to")), close())}>
                  {tr("Follow bucket rules")}
                </MenuItem>
              ) : (
                <MenuItem icon={<ZapOff size={14} />} onClick={() => (each((c) => (c.skipRules ? null : { skipRules: true }), tr("Bucket rules now skip")), close())}>
                  {tr("Skip bucket rules")}
                </MenuItem>
              ))}
            <MenuItem
              icon={<Copy size={14} />}
              onClick={() => {
                const st = useStore.getState();
                const copies = picked.map((c) => st.duplicateCard(c.id));
                toast(tr("Duplicated {plural}", { plural }), { undo: true });
                close();
                // The copies are picked now, so they can be moved or changed straight away.
                clearSelected();
                st.selectCards(copies);
              }}
            >
              {tr("Duplicate")}
            </MenuItem>
            {ai && (
              <>
                <div className="menu-sep" />
                <MenuItem icon={<ClipboardCopy size={14} />} onClick={() => (copyText(workOrder(boardId, picked, tr("{n} selected cards", { n }))), close())}>
                  {tr("Copy work order")}
                </MenuItem>
                <MenuItem icon={<Bot size={14} />} onClick={() => (setOverlay({ aiDialog: { task: "tidy", boardId, cardIds: selected } }), close())}>
                  {tr("Ask AI about these…")}
                </MenuItem>
              </>
            )}
          </div>
        )}
      </Popover>
      <button className="icon-btn" title={tr("Clear selection (Esc)")} aria-label={tr("Clear selection")} onClick={clearSelected}>
        <X size={15} />
      </button>
      <span className="muted small sel-hint">{tr("Click cards to add or remove, Shift+click for a range. Esc or a click on empty space clears.")}</span>
    </div>
  );
}
