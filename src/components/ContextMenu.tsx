import { boardPeople } from "../assign";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { archiveCard, deleteCard } from "../actions";
import { cardDestinations, cardsFor, sendCards } from "../cardTransfer";
import { createPortal } from "react-dom";
import { addDays, addHours, nextMonday, setHours, setMinutes } from "date-fns";
import {
  Archive,
  ArrowRightLeft,
  Bell,
  BellRing,
  MessagesSquare,
  Timer,
  BookmarkPlus,
  Bot,
  Hourglass,
  Pause,
  Play,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleDashed,
  Copy,
  ExternalLink,
  Flag,
  GitFork,
  Network,
  Kanban,
  Link2,
  MonitorSmartphone,
  Repeat,
  Sun,
  Tag,
  Trash2,
  UserPlus,
  ClipboardCopy,
  ListChecks,
  MoreHorizontal,
  ZapOff,
  SlidersHorizontal,
} from "lucide-react";
import { openCardDisplay } from "./CardDisplay";
import type { ID } from "../types";
import { copyCards, copyCardsTo, moveCardsTo } from "../cardClipboard";
import { useStore } from "../store";
import { featureOn, type Feature } from "../features";
import { isServer } from "../server";
import { discuss, toggleWatch, useSocial } from "../social";
import { openSprints } from "../sprints";
import { openLinked } from "./LinkedSheet";
import { byOrder, describeRecurrence, priorityList, PROGRESS, RECURRENCE_PRESETS, relatedSet, toISO, safeArea } from "../utils";
import { Avatar } from "./ui";
import { CardPicker, LabelPicker } from "./pickers";
import { setProgress, toggleDone } from "../blocked";
import { tr, format, plural } from "../i18n";

export interface MenuEntry {
  label?: ReactNode;
  icon?: ReactNode;
  onClick?: () => void;
  checked?: boolean;
  danger?: boolean;
  separator?: boolean;
  /** Nested items, or arbitrary content (e.g. a picker) shown in a flyout. */
  submenu?: MenuEntry[] | ((close: () => void) => ReactNode);
  /** Keep the menu open after clicking (for toggles). */
  keepOpen?: boolean;
  /** Only shown while this feature group is on (Settings > Features). */
  feature?: Feature;
  /** On touch screens, stays in the short menu; the rest goes under More. */
  main?: boolean;
}

// ---- Host: one context menu at a time, opened from anywhere ----
let show: ((m: { x: number; y: number; build: () => MenuEntry[] } | null) => void) | null = null;

export function openContextMenu(e: React.MouseEvent, build: () => MenuEntry[]) {
  e.preventDefault();
  e.stopPropagation();
  show?.({ x: e.clientX, y: e.clientY, build });
}

export function openCardMenu(e: React.MouseEvent, cardId: ID) {
  openContextMenu(e, () => cardMenu(cardId));
}

export function ContextMenuHost() {
  const [menu, setMenu] = useState<{ x: number; y: number; build: () => MenuEntry[] } | null>(null);
  // Re-render on store changes so checkmarks stay current while the menu is open.
  useStore((s) => s.data);
  useEffect(() => {
    show = setMenu;
    return () => {
      show = null;
    };
  }, []);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".ctx-menu")) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [menu]);
  if (!menu) return null;
  // Every menu leaves out items whose feature group is off (Settings > Features).
  const items = withFeatures(menu.build());
  if (!items.length) return null;
  return createPortal(<MenuPanel items={items} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />, document.body);
}

function MenuPanel({
  items,
  x,
  y,
  onClose,
  flipFrom,
}: {
  items: MenuEntry[] | ((close: () => void) => ReactNode);
  x: number;
  y: number;
  onClose: () => void;
  /** Parent panel's left edge — a submenu flips to the left of it if needed. */
  flipFrom?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y, ready: false });
  const [openSub, setOpenSub] = useState<number | null>(null);
  const [subPos, setSubPos] = useState({ x: 0, y: 0, parentLeft: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Keep clear of the phone's status bar and gesture bar (zero on a computer).
    const safe = safeArea();
    el.style.maxHeight = `${window.innerHeight - safe.top - safe.bottom - 16}px`;
    const { offsetWidth: w, offsetHeight: h } = el;
    let left = x;
    const right = window.innerWidth - safe.right - 8;
    if (left + w > right) left = flipFrom !== undefined ? flipFrom - w + 4 : right - w;
    const top = Math.max(safe.top + 8, Math.min(y, window.innerHeight - safe.bottom - h - 8));
    setPos({ left: Math.max(safe.left + 8, left), top, ready: true });
  }, [x, y, flipFrom]);

  return (
    <div
      ref={ref}
      className="ctx-menu"
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? "visible" : "hidden" }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {typeof items === "function"
        ? items(onClose)
        : items.map((it, i) =>
            it.separator ? (
              <div key={i} className="ctx-sep" />
            ) : (
              <button
                key={i}
                className={`ctx-item ${it.danger ? "danger" : ""} ${openSub === i ? "open" : ""}`}
                onMouseEnter={(e) => {
                  if (it.submenu) {
                    const r = e.currentTarget.getBoundingClientRect();
                    setSubPos({ x: r.right - 2, y: r.top - 5, parentLeft: pos.left });
                    setOpenSub(i);
                  } else setOpenSub(null);
                }}
                onClick={(e) => {
                  if (it.submenu) {
                    // Touch screens have no hover: a tap opens the submenu.
                    const r = e.currentTarget.getBoundingClientRect();
                    setSubPos({ x: r.right - 2, y: r.top - 5, parentLeft: pos.left });
                    setOpenSub(i);
                    return;
                  }
                  it.onClick?.();
                  if (!it.keepOpen) onClose();
                }}
              >
                <span className="ctx-icon">{it.checked !== undefined ? it.checked && <Check size={14} /> : it.icon}</span>
                <span className="grow">{it.label}</span>
                {it.submenu && <ChevronRight size={14} className="muted" />}
              </button>
            ),
          )}
      {openSub !== null && typeof items !== "function" && items[openSub]?.submenu && (
        <MenuPanel
          key={openSub}
          items={items[openSub].submenu!}
          x={subPos.x}
          y={subPos.y}
          flipFrom={subPos.parentLeft}
          onClose={onClose}
        />
      )}
    </div>
  );
}

// ---- The card menu ----
function cardMenu(cardId: ID): MenuEntry[] {
  const st = useStore.getState();
  const { data } = st;
  const card = data.cards[cardId];
  if (!card) return [];
  const set = (patch: Parameters<typeof st.updateCard>[1]) => useStore.getState().updateCard(cardId, patch);
  const done = card.progress === "completed";
  const lists = Object.values(data.lists)
    .filter((l) => l.boardId === card.boardId && !l.archived)
    .sort(byOrder);
  const boards = Object.values(data.boards)
    .filter((b) => !b.archived && b.id !== card.boardId)
    .sort(byOrder);
  const today = new Date();
  const running = card.time.some((t) => t.end === null);
  const hasRelations = relatedSet(cardId, data.cards, false).size > 1;
  const at = (d: Date) => format(d, "yyyy-MM-dd'T'HH:mm");
  const tomorrow9 = setMinutes(setHours(addDays(today, 1), 9), 0);

  const items: MenuEntry[] = [
    { main: true, label: tr("Open"), icon: <ExternalLink size={14} />, onClick: () => st.openCard(cardId) },
    {
      main: true,
      label: st.selected.includes(cardId) ? tr("Unselect") : tr("Select"),
      icon: <ListChecks size={14} />,
      onClick: () => st.toggleSelected(cardId),
    },
    // Part of Board looks; still there for a card that already has its own choices.
    ...(featureOn(data.settings, "looks") || card.badges
      ? [{ label: card.badges ? tr("Card display (custom)…") : tr("Card display…"), icon: <SlidersHorizontal size={14} />, onClick: () => openCardDisplay(cardId) }]
      : []),
    {
      main: true,
      label: done ? tr("Mark incomplete") : tr("Mark complete"),
      icon: done ? <CircleDashed size={14} /> : <CheckCircle2 size={14} />,
      onClick: () => toggleDone(card),
    },
    {
      main: true,
      label: card.myDay === toISO(today) ? tr("Remove from My Day") : tr("Add to My Day"),
      icon: <Sun size={14} />,
      onClick: () => set({ myDay: card.myDay === toISO(today) ? null : toISO(today) }),
    },
    { separator: true },
    {
      label: tr("Progress"),
      icon: <CircleDashed size={14} />,
      submenu: PROGRESS.map((p) => ({ label: p.name, checked: card.progress === p.id, onClick: () => setProgress(cardId, p.id) })),
    },
    {
      main: true,
      label: tr("Priority"),
      icon: <Flag size={14} />,
      submenu: priorityList(data.boards[card.boardId]).map((p) => ({
        label: (
          <span className="row gap-sm">
            <span className="dot" style={{ background: p.color }} />
            {p.name}
          </span>
        ),
        checked: card.priority === p.id,
        onClick: () => set({ priority: p.id }),
      })),
    },
    {
      main: true,
      label: tr("Labels"),
      icon: <Tag size={14} />,
      submenu: () => <LiveLabelPicker cardId={cardId} />,
    },
    {
      main: true,
      label: tr("Assign"),
      icon: <UserPlus size={14} />,
      submenu: boardPeople(data, card.boardId).length
        ? boardPeople(data, card.boardId).map((p) => ({
            label: (
              <span className="row gap-sm">
                <Avatar name={p} size={18} />
                {p}
              </span>
            ),
            checked: card.assignees.includes(p),
            keepOpen: true,
            onClick: () => {
              const cur = useStore.getState().data.cards[cardId].assignees;
              set({ assignees: cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p] });
            },
          }))
        : [{ label: <span className="muted">{tr("Add people in Settings")}</span> }],
    },
    {
      main: true,
      label: tr("Due date"),
      icon: <Calendar size={14} />,
      submenu: [
        { label: tr("Today"), onClick: () => set({ dueDate: toISO(today) }) },
        { label: tr("Tomorrow"), onClick: () => set({ dueDate: toISO(addDays(today, 1)) }) },
        { label: tr("Next week (Mon)"), onClick: () => set({ dueDate: toISO(nextMonday(today)) }) },
        { label: tr("In 2 weeks"), onClick: () => set({ dueDate: toISO(addDays(today, 14)) }) },
        ...(card.dueDate ? [{ separator: true }, { label: tr("Remove due date"), onClick: () => set({ dueDate: null }) }] : []),
      ],
    },
    {
      label: tr("Repeat"),
      icon: <Repeat size={14} />,
      feature: "planning",
      submenu: [
        ...RECURRENCE_PRESETS.map((p) => ({
          label: p.name,
          checked: p.rule ? !!card.recurrence && describeRecurrence(card.recurrence) === describeRecurrence(p.rule) : !card.recurrence,
          onClick: () => set({ recurrence: p.rule, ...(p.rule && !card.dueDate ? { dueDate: toISO(today) } : {}) }),
        })),
        { separator: true },
        { label: tr("Custom…"), onClick: () => st.openCard(cardId) },
      ],
    },
    {
      label: tr("Remind me"),
      icon: <Bell size={14} />,
      submenu: [
        { label: tr("In 1 hour"), onClick: () => set({ reminder: at(addHours(today, 1)) }) },
        { label: tr("In 3 hours"), onClick: () => set({ reminder: at(addHours(today, 3)) }) },
        { label: tr("Tomorrow 9:00"), onClick: () => set({ reminder: at(tomorrow9) }) },
        { label: tr("Next Monday 9:00"), onClick: () => set({ reminder: at(setMinutes(setHours(nextMonday(today), 9), 0)) }) },
        ...(card.reminder ? [{ separator: true }, { label: tr("Remove reminder"), onClick: () => set({ reminder: null }) }] : []),
      ],
    },
    {
      label: running ? tr("Pause timer") : tr("Start timer"),
      icon: running ? <Pause size={14} /> : <Play size={14} />,
      // A running timer can always be paused.
      feature: running ? undefined : "time",
      onClick: () => (running ? st.stopTimer() : st.startTimer(cardId)),
    },
    {
      label: tr("Focus countdown"),
      icon: <Hourglass size={14} />,
      feature: "time",
      submenu: [10, 15, 25, 30, 45, 60].map((m) => ({ label: tr("{m} minutes", { m }), onClick: () => st.startFocus(m, cardId) })),
    },
    { separator: true },
    {
      main: true,
      label: tr("Move to bucket"),
      icon: <ArrowRightLeft size={14} />,
      submenu: lists.map((l) => ({
        label: l.title,
        checked: card.listId === l.id,
        onClick: () => set({ listId: l.id }),
      })),
    },
    ...((): MenuEntry[] => {
      // Acts on every selected card when this card is one of them.
      const ids = cardsFor(cardId);
      const many = ids.length > 1 ? ` (${ids.length})` : "";
      const to = (copy: boolean): MenuEntry => ({
        label: copy ? tr("Copy to board{many}", { many }) : tr("Move to board{many}", { many }),
        icon: copy ? <Copy size={14} /> : <Kanban size={14} />,
        submenu: boards.length
          ? boards.map((b) => {
              const bl = Object.values(data.lists)
                .filter((l) => l.boardId === b.id && !l.archived)
                .sort(byOrder);
              return {
                label: (
                  <span className="row gap-sm">
                    <span className="board-dot" style={{ background: b.color }} />
                    {b.title}
                  </span>
                ),
                submenu: bl.length
                  ? bl.map((l) => ({
                      label: l.title,
                      onClick: () => {
                        if (copy) copyCardsTo(ids, b.id, l.id);
                        else moveCardsTo(ids, b.id, l.id);
                        useStore.getState().clearSelected();
                        useStore.getState().toast(
                          copy
                            ? tr("Copied {what} to {board}: {bucket}", { what: ids.length === 1 ? `“${card.title}”` : plural(ids.length, "card"), board: b.title, bucket: l.title })
                            : tr("Moved {what} to {board}: {bucket}", { what: ids.length === 1 ? `“${card.title}”` : plural(ids.length, "card"), board: b.title, bucket: l.title }),
                          { undo: true },
                        );
                      },
                    }))
                  : [{ label: <span className="muted">{tr("No buckets")}</span> }],
              };
            })
          : [{ label: <span className="muted">{tr("No other boards")}</span> }],
      });
      return [to(false), to(true)];
    })(),
    // Your other devices (a phone connected to this computer, or your computer and servers from a phone).
    ...((): MenuEntry[] => {
      const dests = cardDestinations();
      if (!dests.length) return [];
      const ids = cardsFor(cardId);
      const many = ids.length > 1 ? ` (${ids.length})` : "";
      const to = (move: boolean): MenuEntry => ({
        label: move ? tr("Move to device{many}", { many }) : tr("Copy to device{many}", { many }),
        icon: <MonitorSmartphone size={14} />,
        submenu: dests.map((d) => ({
          label: d.name,
          submenu: d.boards.map((b) => ({
            label: (
              <span className="row gap-sm">
                <span className="board-dot" style={{ background: b.color }} />
                {b.title}
              </span>
            ),
            onClick: () => void sendCards(ids, d, b.id, move),
          })),
        })),
      });
      return [to(true), to(false)];
    })(),
    {
      label: tr("Link to task…"),
      icon: <Link2 size={14} />,
      feature: "linking",
      submenu: (close) => (
        <CardPicker
          exclude={[cardId, ...card.links.map((l) => l.cardId)]}
          onPick={(id) => {
            useStore.getState().linkCards(cardId, id, "relates");
            close();
          }}
        />
      ),
    },
    ...(hasRelations
      ? [
          { label: tr("Linked tasks…"), icon: <Network size={14} />, onClick: () => openLinked(cardId) },
          {
            label: tr("Show related tasks"),
            icon: <GitFork size={14} />,
            onClick: () => {
              st.navigate({ page: "board", boardId: card.boardId });
              st.setFilter(card.boardId, { relatedTo: cardId, relatedDeep: false });
            },
          },
        ]
      : []),
    ...(isServer
      ? [
          { label: tr("Follow"), icon: <BellRing size={14} />, checked: useSocial.getState().watching.includes(cardId), onClick: () => void toggleWatch(cardId) },
          ...(data.boards[card.boardId]?.chat && data.boards[card.boardId].mine?.chat === "write"
            ? [{ label: tr("Discuss in chat"), icon: <MessagesSquare size={14} />, feature: "chat" as const, onClick: () => discuss(cardId) }]
            : []),
        ]
      : []),
    ...(openSprints(data.boards[card.boardId]).length
      ? [
          {
            label: tr("Sprint"),
            icon: <Timer size={14} />,
            feature: "sprints" as const,
            submenu: [{ label: tr("(none)"), checked: !card.sprintId, onClick: () => set({ sprintId: null }) }].concat(
              openSprints(data.boards[card.boardId]).map((x) => ({ label: x.name, checked: card.sprintId === x.id, onClick: () => set({ sprintId: x.id }) })),
            ),
          },
        ]
      : []),
    {
      label: tr("Skip bucket rules"),
      icon: <ZapOff size={14} />,
      checked: !!card.skipRules,
      feature: "automation",
      onClick: () => set({ skipRules: !card.skipRules || undefined }),
    },
    {
      label: tr("Ask AI about this…"),
      icon: <Bot size={14} />,
      feature: "ai",
      onClick: () => st.setOverlay({ aiDialog: { task: "tidy", boardId: card.boardId, cardIds: cardsFor(cardId) } }),
    },
    { label: tr("Duplicate"), icon: <Copy size={14} />, onClick: () => st.duplicateCard(cardId) },
    { label: tr("Copy card"), icon: <ClipboardCopy size={14} />, onClick: () => copyCards(card.boardId, [card], card.title) },
    {
      label: tr("Save as template"),
      icon: <BookmarkPlus size={14} />,
      onClick: () => {
        st.saveTemplate(cardId, card.title);
        st.toast(tr("Saved template \"{title}\" (rename it in Settings)", { title: card.title }));
      },
    },
    {
      main: true,
      label: tr("Archive"),
      icon: <Archive size={14} />,
      onClick: () => archiveCard(card),
    },
    {
      main: true,
      label: tr("Delete"),
      icon: <Trash2 size={14} />,
      danger: true,
      onClick: () => void deleteCard(card),
    },
  ];
  // A finger's menu: what people use most, on one screen without scrolling, and the rest one tap away.
  if (!matchMedia("(max-width: 680px), (hover: none) and (pointer: coarse)").matches) return items;
  const more = withFeatures(items.filter((i) => !i.main));
  const end = items.findIndex((i) => i.danger) - 1;
  const short = items.filter((i, n) => i.main || (i.separator && n < end));
  return [
    ...short.slice(0, -2),
    ...(more.length ? [{ separator: true }, { label: tr("More"), icon: <MoreHorizontal size={14} />, submenu: more }] : []),
    ...short.slice(-2),
  ];
}

/** Leaves out items whose feature group is turned off, and any separator that ends up doubled. */
function withFeatures(items: MenuEntry[]): MenuEntry[] {
  const settings = useStore.getState().data.settings;
  const kept = items.filter((i) => !i.feature || featureOn(settings, i.feature));
  return kept.filter((i, n) => !i.separator || (n > 0 && n < kept.length - 1 && !kept[n - 1].separator));
}

function LiveLabelPicker({ cardId }: { cardId: ID }) {
  const card = useStore((s) => s.data.cards[cardId]);
  const board = useStore((s) => (card ? s.data.boards[card.boardId] : undefined));
  if (!card || !board) return null;
  return (
    <LabelPicker
      board={board}
      selected={card.labelIds}
      onToggle={(id, on) => {
        const cur = useStore.getState().data.cards[cardId].labelIds;
        useStore.getState().updateCard(cardId, { labelIds: on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id) });
      }}
    />
  );
}
