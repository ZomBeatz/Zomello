import { useShallow } from "zustand/react/shallow";
import { ChevronLeft, Lock, Columns3 } from "lucide-react";
import { createPortal } from "react-dom";
import { isServer, ownsBoard } from "../../server";
import { mayMoveInto, useSocial } from "../../social";
import { useEffect, useMemo, useRef, useState } from "react";
import { archiveList, deleteList as deleteListAction } from "../../actions";
import { useDragSensors, useIsPhone } from "../../mobile";
import { EFFORTS, boardPeople } from "../../assign";
import { rebalance } from "../AutoAssign";
import {
  closestCenter,
  closestCorners,
  DndContext,
  pointerWithin,
  DragOverlay,
  KeyboardSensor,
  useDroppable,
  useSensor,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Archive,
  ChevronDown,
  ChevronRight,
  ArrowDownUp,
  Check,
  ChevronsLeftRight,
  SlidersHorizontal,
  ClipboardCopy,
  Bot,
  Gauge,
  LayoutTemplate,
  MoreHorizontal,
  Plus,
  Trash2,
  X,
  ClipboardPaste,
  ListChecks,
  Wand2,
  Scale,
  Zap,
} from "lucide-react";
import type { BadgeKey, BadgeMode, Board, Card, GroupBy, ID, List, Priority, Progress } from "../../types";
import { useStore } from "../../store";
import { useWhen, withWhen } from "../WhenChip";
import { buildGroups, byOrder, priorityList, priorityMeta, PROGRESS, SORT_MODES, sortCards, type Group } from "../../utils";
import { CardTile } from "../CardTile";
import { Avatar, InlineEdit, MenuItem, Modal, Popover } from "../ui";
import { BADGES } from "../BoardCustomize";
import { LabelPicker } from "../pickers";
import { useFeature } from "../../features";
import { copyText } from "../../clipboard";
import { workOrder } from "../../ai";
import { tr, trx } from "../../i18n";
import { dragWords } from "../../dragWords";

const COL_PREFIX = "col:";
/** The bucket names shown at the top of a phone while dragging a card: drop on one to move it there. */
const CHIP_PREFIX = "chip:";

/**
 * Phone dragging: hold a card near the left or right edge and the board moves over one bucket
 * (again every ~0.5 s while you keep holding), instead of racing to the end.
 */
function useEdgePaging(enabled: boolean) {
  const st = useRef({ x: -1, since: 0, timer: 0 as unknown as ReturnType<typeof setInterval> });
  return useMemo(
    () => ({
      start() {
        if (!enabled) return;
        document.body.classList.add("dragging-card");
        st.current.x = -1;
        st.current.since = 0;
        clearInterval(st.current.timer);
        st.current.timer = setInterval(() => {
          const { x } = st.current;
          const w = window.innerWidth;
          const dir = x < 0 ? 0 : x < w * 0.18 ? -1 : x > w * 0.82 ? 1 : 0;
          if (!dir) return void (st.current.since = 0);
          const now = Date.now();
          if (!st.current.since) return void (st.current.since = now);
          if (now - st.current.since < 300) return;
          st.current.since = now + 250; // the next page waits a little longer
          const board = document.querySelector<HTMLElement>(".board-content");
          const col = document.querySelector<HTMLElement>(".kanban .column");
          if (board && col) board.scrollBy({ left: dir * (col.offsetWidth + 10), behavior: "smooth" });
        }, 100);
      },
      move(x: number) {
        st.current.x = x;
      },
      stop() {
        clearInterval(st.current.timer);
        document.body.classList.remove("dragging-card");
      },
    }),
    [enabled],
  );
}

/**
 * Computers: getting along a long board. Drag the board's empty space sideways (the gaps, below the buckets,
 * a bucket's empty part), or turn the mouse wheel where nothing scrolls up and down (bucket names, gaps,
 * short buckets). Trackpads, and Shift with the wheel, already go sideways. Arrows at the edges page along.
 */
function useBoardScroll(kanban: React.RefObject<HTMLDivElement | null>, enabled: boolean) {
  const [edges, setEdges] = useState<{ left: boolean; right: boolean; jump: boolean; stage: HTMLElement | null }>({ left: false, right: false, jump: false, stage: null });
  useEffect(() => {
    const k = kanban.current;
    const el = k?.closest<HTMLElement>(".board-content");
    if (!enabled || !k || !el) return;
    const update = () => {
      const max = el.scrollWidth - el.clientWidth;
      const left = el.scrollLeft > 4;
      const right = el.scrollLeft < max - 4;
      const stage = el.parentElement;
      // Go to bucket is for buckets that don't all fit; "+ Add bucket" past the edge doesn't count.
      const cols = [...k.querySelectorAll<HTMLElement>(":scope > .column, :scope > * > .column")];
      const span = cols.length ? cols[cols.length - 1].getBoundingClientRect().right - cols[0].getBoundingClientRect().left : 0;
      const jump = span > el.clientWidth;
      setEdges((e) => (e.left === left && e.right === right && e.jump === jump && e.stage === stage ? e : { left, right, jump, stage }));
      k.classList.toggle("pannable", max > 4);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const sizes = new ResizeObserver(update);
    sizes.observe(el);
    sizes.observe(k);

    const empty = (t: HTMLElement) => t === el || t === k || t.classList.contains("column") || t.classList.contains("column-body");
    let end: (() => void) | null = null;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.pointerType !== "mouse" || !empty(e.target as HTMLElement) || el.scrollWidth <= el.clientWidth) return;
      const x0 = e.clientX;
      const left0 = el.scrollLeft;
      let moving = false;
      const move = (ev: PointerEvent) => {
        const dx = ev.clientX - x0;
        if (!moving) {
          if (Math.abs(dx) < 5) return;
          moving = true;
          document.body.classList.add("panning-board");
          // Hold the pointer: the moves keep coming outside the board (and the window), and nothing under
          // the mouse (text, links, the sidebar) can start its own drag and cancel the pan halfway. That
          // made the board jump when the mouse left it.
          try {
            el.setPointerCapture(e.pointerId);
          } catch {
            /* the pointer is already gone */
          }
          getSelection()?.removeAllRanges();
        }
        el.scrollLeft = left0 - dx;
      };
      const up = () => {
        end?.();
        if (!moving) return;
        // The click that ends a drag isn't a click on the board (which would end picking cards).
        const eat = (c: MouseEvent) => c.stopPropagation();
        window.addEventListener("click", eat, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", eat, { capture: true }), 0);
      };
      end = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        window.removeEventListener("blur", up);
        if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
        document.body.classList.remove("panning-board");
        end = null;
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      window.addEventListener("blur", up);
    };
    const wheel = (e: WheelEvent) => {
      if (useStore.getState().data.settings.wheelSideways === false) return;
      if (e.ctrlKey || e.shiftKey || !e.deltaY || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || el.scrollWidth <= el.clientWidth) return;
      // Anything under the mouse that scrolls up and down (a long bucket, the board itself) keeps the wheel.
      for (let n = e.target as HTMLElement | null; n; n = n === el ? null : n.parentElement) {
        if (n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return;
      }
      e.preventDefault();
      el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? el.clientWidth : 1);
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      end?.();
      sizes.disconnect();
      el.removeEventListener("scroll", update);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("wheel", wheel);
      k.classList.remove("pannable");
      setEdges({ left: false, right: false, jump: false, stage: null });
    };
  }, [kanban, enabled]);
  return edges;
}

/** Arrows at the board's left and right edges, while there's more that way: a click moves a screenful along. */
function EdgeArrows({ left, right, jump, stage }: { left: boolean; right: boolean; jump: boolean; stage: HTMLElement | null }) {
  if (!stage || (!left && !right)) return null;
  const page = (dir: number) => {
    const el = stage.querySelector<HTMLElement>(":scope > .board-content");
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    el?.scrollBy({ left: dir * Math.max(280, el.clientWidth * 0.8), behavior: calm ? "auto" : "smooth" });
  };
  return createPortal(
    <>
      {jump && <BucketJump stage={stage} />}
      {left && (
        <button className="board-edge left" title={tr("Scroll left")} aria-label={tr("Scroll left")} onClick={() => page(-1)}>
          <ChevronLeft size={20} />
        </button>
      )}
      {right && (
        <button className="board-edge right" title={tr("Scroll right")} aria-label={tr("Scroll right")} onClick={() => page(1)}>
          <ChevronRight size={20} />
        </button>
      )}
    </>,
    stage,
  );
}

/** A long board: every bucket by name, one click away (instead of dragging or paging across). */
function BucketJump({ stage }: { stage: HTMLElement }) {
  const [names, setNames] = useState<{ title: string; el: HTMLElement }[] | null>(null);
  const el = () => stage.querySelector<HTMLElement>(":scope > .board-content");
  const open = () => {
    const cols = [...stage.querySelectorAll<HTMLElement>(".kanban > .column, .kanban > * > .column")];
    setNames(cols.map((c, i) => ({ title: c.querySelector(".column-title")?.textContent?.trim() || tr("Bucket {n}", { n: i + 1 }), el: c })));
  };
  const go = (col: HTMLElement) => {
    const box = el();
    setNames(null);
    if (!box) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const left = col.getBoundingClientRect().left - box.getBoundingClientRect().left + box.scrollLeft - 20;
    box.scrollTo({ left, behavior: calm ? "auto" : "smooth" });
    col.classList.add("flash-here");
    setTimeout(() => col.classList.remove("flash-here"), 1700);
  };
  useEffect(() => {
    if (!names) return;
    const close = (e: Event) => {
      if (!(e.target as HTMLElement).closest?.(".board-jump")) setNames(null);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setNames(null);
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", esc);
    };
  }, [names]);
  return (
    <div className="board-jump">
      {names && (
        <div className="board-jump-menu" role="menu">
          {names.map((n, i) => (
            <button key={i} role="menuitem" onClick={() => go(n.el)}>
              {n.title}
            </button>
          ))}
        </div>
      )}
      <button className="board-jump-btn" aria-expanded={!!names} onClick={() => (names ? setNames(null) : open())} title={tr("Go to a bucket")}>
        <Columns3 size={14} />{" "}{tr("Go to bucket")}
      </button>
    </div>
  );
}

/**
 * Keyboard dragging (for people not using a mouse): focus a card or bucket header, press Shift+Space to
 * pick it up, arrow keys to move, Space to drop, Esc to cancel. Unlike the library default (plain Space,
 * from anywhere inside), this only starts on the focused card/header itself — so typing a space in a
 * title box, or pressing Space on a focused card, does nothing unexpected.
 */
class DeliberateKeyboardSensor extends KeyboardSensor {
  static activators: typeof KeyboardSensor.activators = [
    {
      eventName: "onKeyDown",
      handler: (event, { onActivation }) => {
        const e = (event as React.KeyboardEvent).nativeEvent;
        if (e.code !== "Space" || !e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return false;
        const { target, currentTarget } = event as React.KeyboardEvent;
        const t = target as HTMLElement;
        // Never from text boxes / buttons; only from the draggable itself or the card directly inside it.
        if (t.closest("input, textarea, select, button, [contenteditable]")) return false;
        if (t !== currentTarget && t.parentElement !== currentTarget) return false;
        event.preventDefault();
        onActivation?.({ event: e });
        return true;
      },
    },
  ];
}
const DRAGGABLE: GroupBy[] = ["bucket", "progress", "priority", "assignee", "due"];

export function KanbanView({
  board,
  lists,
  cards,
  groupBy,
}: {
  board: Board;
  lists: List[];
  cards: Card[];
  groupBy: GroupBy;
}) {
  const people = useStore(useShallow((s) => boardPeople(s.data, board.id)));
  const allCards = useStore((s) => s.data.cards);
  const applyCardOrder = useStore((s) => s.applyCardOrder);
  const reorderLists = useStore((s) => s.reorderLists);

  const groups = useMemo(
    () =>
      buildGroups(groupBy, board, lists, cards, people).map((g) =>
        g.list && g.list.sort !== "custom" ? { ...g, cards: sortCards(g.cards, g.list.sort, g.list.sortDesc, board) } : g,
      ),
    [groupBy, board, lists, cards, people],
  );
  const listNames = useMemo(() => Object.fromEntries(lists.map((l) => [l.id, l.title])), [lists]);

  // Like Planner/Teams: completed cards are tucked into a collapsible section under each column
  // (except when grouping by progress, where "Completed" is its own column).
  // A bucket that completes its cards (e.g. "Done") shows them instead.
  const hideCompleted = groupBy !== "progress";
  const tucks = (g: Group) => hideCompleted && g.list?.autoProgress !== "completed";
  const isActive = (c: Card, g: Group) => !tucks(g) || c.progress !== "completed";
  const completedByGroup = useMemo(
    () =>
      Object.fromEntries(
        groups.map((g) => [
          g.id,
          tucks(g)
            ? g.cards.filter((c) => c.progress === "completed").sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))
            : [],
        ]),
      ),
    [groups, hideCompleted],
  );

  // While dragging, a local copy of column contents lets cards hop between columns live.
  const [dragCols, setDragCols] = useState<Record<string, ID[]> | null>(null);
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null);
  const columns = useMemo(
    () => dragCols ?? Object.fromEntries(groups.map((g) => [g.id, g.cards.filter((c) => isActive(c, g)).map((c) => c.id)])),
    [dragCols, groups, hideCompleted],
  );
  const canDrag = DRAGGABLE.includes(groupBy);

  const sensors = useDragSensors(6, useSensor(DeliberateKeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const phone = useIsPhone();
  const edge = useEdgePaging(phone);
  const kanbanRef = useRef<HTMLDivElement>(null);
  const edges = useBoardScroll(kanbanRef, !phone);

  const findContainer = (id: UniqueIdentifier, cols = columns): string | undefined => {
    const s = String(id);
    if (s.startsWith(CHIP_PREFIX)) return s.slice(CHIP_PREFIX.length);
    if (s in cols) return s;
    return Object.keys(cols).find((k) => cols[k].includes(s));
  };

  const collision: CollisionDetection = (args) => {
    const type = args.active.data.current?.type;
    if (type !== "column") {
      // A finger over one of the bucket names at the top wins over whatever is underneath.
      const chips = args.droppableContainers.filter((c) => c.data.current?.type === "chip");
      const hit = chips.length ? pointerWithin({ ...args, droppableContainers: chips }) : [];
      if (hit.length) return hit;
    }
    const droppableContainers = args.droppableContainers.filter((c) =>
      type === "column" ? c.data.current?.type === "column" : c.data.current?.type !== "column" && c.data.current?.type !== "chip",
    );
    return (type === "column" ? closestCenter : closestCorners)({ ...args, droppableContainers });
  };

  const pointer = useRef<[number, number] | null>(null);
  useEffect(() => {
    const at = (e: PointerEvent | TouchEvent) => {
      const p = "touches" in e ? e.touches[0] : e;
      if (p) pointer.current = [p.clientX, p.clientY];
    };
    window.addEventListener("pointermove", at, true);
    window.addEventListener("touchmove", at, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointermove", at, true);
      window.removeEventListener("touchmove", at, true);
    };
  }, []);

  const onDragStart = ({ active }: DragStartEvent) => {
    setActiveId(active.id);
    if (phone) navigator.vibrate?.(12); // a small tick when the card lifts (Android)
    if (active.data.current?.type === "card") edge.start();
    if (active.data.current?.type === "card") setDragCols(columns);
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over || active.data.current?.type !== "card" || !dragCols) return;
    if (String(over.id).startsWith(CHIP_PREFIX)) return; // bucket names only act on drop
    const from = findContainer(active.id, dragCols);
    const to = findContainer(over.id, dragCols);
    if (!from || !to || from === to) return;
    if (!groups.find((g) => g.id === to)?.patch) return;
    setDragCols((prev) => {
      if (!prev) return prev;
      const id = String(active.id);
      const toArr = prev[to].filter((x) => x !== id);
      const overIdx = toArr.indexOf(String(over.id));
      toArr.splice(overIdx >= 0 ? overIdx : toArr.length, 0, id);
      return { ...prev, [from]: prev[from].filter((x) => x !== id), [to]: toArr };
    });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    edge.stop();
    const cols = dragCols;
    setActiveId(null);
    setDragCols(null);
    // Dropped on the chat: link the card there, and leave it where it was.
    if (active.data.current?.type === "card" && pointer.current && document.elementsFromPoint(...pointer.current).some((el) => el.closest("[data-chat-drop]"))) {
      const c = allCards[String(active.id)];
      if (c) useSocial.setState({ insert: { label: `#${c.title}`, token: `#[card:${c.id}]` } });
      return;
    }
    if (!over) return;

    if (active.data.current?.type === "column") {
      const ids = lists.map((l) => l.id);
      const from = ids.indexOf(String(active.id).slice(COL_PREFIX.length));
      const to = ids.indexOf(String(over.id).slice(COL_PREFIX.length));
      if (from >= 0 && to >= 0 && from !== to) reorderLists(arrayMove(ids, from, to));
      return;
    }
    if (!cols) return;
    const id = String(active.id);
    const to = findContainer(over.id, cols);
    // Dropped on a bucket name: show that bucket, so it's clear where the card went.
    if (String(over.id).startsWith(CHIP_PREFIX) && to)
      requestAnimationFrame(() => document.querySelector(`[data-list-id="${to}"]`)?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" }));
    const group = groups.find((g) => g.id === to);
    if (!to || !group?.patch) return;
    // A bucket name puts the card at the end of that bucket.
    let arr = String(over.id).startsWith(CHIP_PREFIX) ? [...cols[to].filter((x) => x !== id), id] : cols[to];
    const oldIdx = arr.indexOf(id);
    const overIdx = arr.indexOf(String(over.id));
    if (oldIdx >= 0 && overIdx >= 0 && oldIdx !== overIdx) arr = arrayMove(arr, oldIdx, overIdx);
    const card = allCards[id];
    const st = useStore.getState();
    // Dragging one of several selected cards takes them all, in their order on the board, after the dragged one.
    const groupOf = (x: ID) => groups.findIndex((g) => g.cards.some((c) => c.id === x));
    const others = st.selected.includes(id)
      ? st.selected
          .filter((x) => x !== id && allCards[x] && groupOf(x) >= 0)
          .sort((a, b) => groupOf(a) - groupOf(b) || allCards[a].order - allCards[b].order)
      : [];
    if (groupBy !== "bucket") {
      // Other groupings only change the field they group by; bucket order is left alone.
      for (const x of [id, ...others]) if (groups[groupOf(x)]?.id !== to) st.updateCard(x, group.patch(allCards[x]));
      return;
    }
    const list = group.list!;
    const arriving = [id, ...others].filter((x) => allCards[x].listId !== list.id);
    if (arriving.length && !mayMoveInto(list)) return st.toast(tr("Only some people can move cards into “{title}”.", { title: list.title }), { key: "locked-bucket" });
    if (list.sort !== "custom") {
      // A sorted bucket decides positions itself, so a drop never rewrites anyone's custom order.
      if (!arriving.length) st.toast(tr("“{title}” is sorted by {name}. Switch it to Custom order to arrange cards by hand.", { title: list.title, name: SORT_MODES.find((m) => m.id === list.sort)!.name }), { key: "sort-hint" });
      else if (arriving.length === 1) st.moveCardToList(arriving[0], list.id);
      else applyCardOrder([...cols[to].filter((x) => !arriving.includes(x)), ...arriving], arriving, group.patch(card));
      return;
    }
    if (others.length) {
      arr = arr.filter((x) => !others.includes(x));
      arr.splice(arr.indexOf(id) + 1, 0, ...others);
    }
    applyCardOrder(arr, arriving, arriving.length ? group.patch(card) : {});
  };

  const activeCard = activeId && !String(activeId).startsWith(COL_PREFIX) ? allCards[String(activeId)] : null;
  const selected = useStore((s) => s.selected);
  const dragCount = activeCard && selected.includes(activeCard.id) ? selected.filter((x) => allCards[x]).length : 0;
  const activeList =
    activeId && String(activeId).startsWith(COL_PREFIX) ? groups.find((g) => `${COL_PREFIX}${g.id}` === activeId) : null;

  const groupTitle = (gid: string) => groups.find((g) => g.id === gid)?.title ?? "";
  const accessibility = dragWords(
    (id) => {
      const s = String(id);
      if (s.startsWith(COL_PREFIX)) return tr("the bucket {name}", { name: groupTitle(s.slice(COL_PREFIX.length)) });
      return allCards[s]?.title ?? tr("the card");
    },
    (id) => {
      const s = String(id);
      if (s.startsWith(COL_PREFIX)) return groupTitle(s.slice(COL_PREFIX.length));
      if (s.startsWith(CHIP_PREFIX)) return groupTitle(s.slice(CHIP_PREFIX.length));
      const card = allCards[s];
      if (card) return groups.find((g) => g.cards.some((c) => c.id === s))?.title ?? listNames[card.listId] ?? "";
      return groupTitle(s);
    },
  );

  return (
    <DndContext
      accessibility={accessibility}
      sensors={sensors}
      collisionDetection={collision}
      onDragStart={onDragStart}
      onDragMove={({ active }) => {
        const r = active.rect.current.translated;
        if (r) edge.move(r.left + r.width / 2);
      }}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      // Phones: no sideways auto-scroll (it flings to the far end); holding at an edge pages one bucket.
      autoScroll={phone ? { threshold: { x: 0, y: 0.15 } } : true}
      onDragCancel={() => {
        edge.stop();
        setActiveId(null);
        setDragCols(null);
      }}
    >
      <div className="kanban" ref={kanbanRef}>
        <SortableContext
          items={groupBy === "bucket" ? groups.map((g) => `${COL_PREFIX}${g.id}`) : []}
          strategy={horizontalListSortingStrategy}
        >
          {groups.map((g) => (
            <Column
              key={g.id}
              group={g}
              board={board}
              lists={lists}
              ids={columns[g.id] ?? []}
              cardsById={allCards}
              groupBy={groupBy}
              listNames={listNames}
              completed={completedByGroup[g.id] ?? []}
              canDrag={canDrag}
            />
          ))}
        </SortableContext>
        {groupBy === "bucket" && <AddList boardId={board.id} />}
      </div>
      {phone && activeCard && <BucketChips groups={groups.filter((g) => g.patch)} />}
      {!activeId && <EdgeArrows {...edges} />}
      <DragOverlay dropAnimation={null}>
        {activeCard ? (
          <div className="drag-overlay">
            <CardTile card={activeCard} board={board} dragging />
            {dragCount > 1 && <span className="drag-count">{dragCount}</span>}
          </div>
        ) : activeList ? (
          <div className="column drag-overlay">
            <div className="column-header">
              <span className="column-title">{activeList.title}</span>
            </div>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

/** Phones: while a card is held, the board's buckets as a row of names at the top. */
function BucketChips({ groups }: { groups: Group[] }) {
  return (
    <div className="bucket-chips" aria-hidden>
      <span className="muted">{tr("Move to")}</span>
      {groups.map((g) => (
        <BucketChip key={g.id} group={g} />
      ))}
    </div>
  );
}

function BucketChip({ group }: { group: Group }) {
  const { setNodeRef, isOver } = useDroppable({ id: `${CHIP_PREFIX}${group.id}`, data: { type: "chip" } });
  return (
    <span ref={setNodeRef} className={`bucket-chip ${isOver ? "over" : ""}`}>
      {group.color && <span className="dot" style={{ background: group.color }} />}
      {group.title}
    </span>
  );
}

function Column({
  group,
  board,
  lists,
  ids,
  cardsById,
  groupBy,
  listNames,
  canDrag,
  completed,
}: {
  group: Group;
  board: Board;
  lists: List[];
  ids: ID[];
  cardsById: Record<ID, Card>;
  groupBy: GroupBy;
  listNames: Record<ID, string>;
  canDrag: boolean;
  completed: Card[];
}) {
  const updateList = useStore((s) => s.updateList);
  const list = group.list;
  const [displayOpen, setDisplayOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const ai = useFeature("ai");
  const automation = useFeature("automation");
  const allLists = useStore((s) => s.data.lists);
  const templates = useStore((s) => s.data.templates);
  const looks = useFeature("looks");
  const sortable = useSortable({
    id: `${COL_PREFIX}${group.id}`,
    data: { type: "column" },
    disabled: groupBy !== "bucket",
  });
  const { setNodeRef: setDropRef } = useDroppable({ id: group.id, data: { type: "container" } });

  const over = list?.wipLimit != null && ids.length > list.wipLimit;
  const style = {
    transform: CSS.Translate.toString(sortable.transform),
    transition: sortable.transition,
    opacity: sortable.isDragging ? 0.4 : 1,
  };

  if (list?.collapsed)
    return (
      <div ref={sortable.setNodeRef} style={style} className="column collapsed" {...sortable.attributes} role="group" aria-label={list.title}>
        <button className="collapsed-inner" onClick={() => updateList(list.id, { collapsed: false })} title={tr("Expand")}>
          <span className="count">{ids.length}</span>
          <span className="vertical">{list.title}</span>
        </button>
      </div>
    );

  return (
    <div ref={sortable.setNodeRef} style={style} className={`column ${over ? "over-limit" : ""}`} data-list-id={list?.id}>
      <div className="column-header" {...sortable.attributes} role="group" aria-label={group.title} {...sortable.listeners}>
        {group.color && <span className="dot" style={{ background: group.color }} />}
        {list ? (
          <InlineEdit className="column-title" value={list.title} onSave={(title) => updateList(list.id, { title })} />
        ) : (
          <span className="column-title">{group.title}</span>
        )}
        {list && list.sort !== "custom" && (
          <SortMenu list={list} lists={lists}>
            {(t) => (
              <button
                className="sort-chip"
                onClick={t}
                onPointerDown={(e) => e.stopPropagation()}
                title={tr("Sorted by {name}{n}", { name: SORT_MODES.find((m) => m.id === list.sort)!.name, n: list.sortDesc ? tr(" (reversed)") : "" })}
              >
                <ArrowDownUp size={12} />
                {SORT_MODES.find((m) => m.id === list.sort)!.name.split(" ")[0]}
              </button>
            )}
          </SortMenu>
        )}
        {isServer && !!list?.approvers?.length && (
          <span className="rules-chip" title={tr("Only these people can move cards in: {names}", { names: approverNames(list, board) })} aria-label={tr("Only some people can move cards in")}>
            <Lock size={12} />
          </span>
        )}
        {list && hasRules(list) && (
          <button
            className="rules-chip"
            aria-label={tr("Bucket rules")}
            title={rulesSummary(list, allLists, templates, board)}
            onClick={() => setRulesOpen(true)}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <Zap size={12} />
          </button>
        )}
        <span className={`count ${over ? "danger" : ""}`}>
          {ids.length}
          {list?.wipLimit != null && ` / ${list.wipLimit}`}
        </span>
        {list && list.sort === "custom" && (
          <SortMenu list={list} lists={lists}>
            {(t) => (
              <button className="icon-btn tiny sort-btn" title={tr("Sort cards")} onClick={t} onPointerDown={(e) => e.stopPropagation()}>
                <ArrowDownUp size={14} />
              </button>
            )}
          </SortMenu>
        )}
        {list && (
          <Popover
            align="right"
            trigger={(_, toggle) => (
              <button className="icon-btn" title={tr("Bucket menu")} aria-label={tr("Bucket menu")} onClick={toggle} onPointerDown={(e) => e.stopPropagation()}>
                <MoreHorizontal size={16} />
              </button>
            )}
          >
            {(close) => (
              <div className="menu">
                <MenuItem icon={<ChevronsLeftRight size={14} />} onClick={() => (updateList(list.id, { collapsed: true }), close())}>
                  {tr("Collapse")}
                </MenuItem>
                {ai && (
                  <>
                    <MenuItem
                      icon={<Bot size={14} />}
                      onClick={() => {
                        close();
                        useStore.getState().setOverlay({ aiDialog: { task: "add", boardId: board.id, listId: list.id } });
                      }}
                    >
                      {tr("Ask AI about this bucket…")}
                    </MenuItem>
                    <MenuItem
                      icon={<ClipboardCopy size={14} />}
                      onClick={() => {
                        close();
                        const cs = Object.values(useStore.getState().data.cards).filter((c) => c.listId === list.id);
                        copyText(workOrder(board.id, cs, tr("Bucket: {title}", { title: list.title })));
                      }}
                    >
                      {tr("Copy work order")}
                    </MenuItem>
                  </>
                )}
                <MenuItem
                  icon={<ListChecks size={14} />}
                  onClick={() => {
                    close();
                    useStore.getState().selectCards(ids);
                  }}
                >
                  {tr("Select all cards")}
                </MenuItem>
                <MenuItem
                  icon={<ClipboardPaste size={14} />}
                  onClick={() => {
                    close();
                    useStore.getState().setOverlay({ pasteCards: { boardId: board.id, listId: list.id } });
                  }}
                >
                  {tr("Paste cards here…")}
                </MenuItem>
                {list.autoAssign && (
                  <MenuItem
                    icon={<Scale size={14} />}
                    onClick={() => {
                      close();
                      const n = rebalance(list.id);
                      useStore.getState().toast(n ? (n === 1 ? tr("Handing out 1 card again") : tr("Handing out {n} cards again", { n })) : tr("Nothing to rebalance: Auto-assign's cards here have all been started."), { key: "auto-assign" });
                    }}
                  >
                    {tr("Rebalance (hand out unstarted cards again)")}
                  </MenuItem>
                )}
                {(automation || hasRules(list)) && (
                  <MenuItem icon={<Wand2 size={14} />} onClick={() => (setRulesOpen(true), close())}>
                    {tr("Bucket rules")}{hasRules(list) ? tr(" (on)") : ""}…
                  </MenuItem>
                )}
                {(looks || !!list.badges) && (
                  <MenuItem icon={<SlidersHorizontal size={14} />} onClick={() => (setDisplayOpen(true), close())}>
                    {tr("Card display")}{list.badges && Object.keys(list.badges).length ? tr(" (custom)") : ""}…
                  </MenuItem>
                )}
                {(automation || list.wipLimit != null) && (
                <label className="menu-item">
                  <Gauge size={14} />
                  <span>{tr("WIP limit")}</span>
                  <input
                    type="number"
                    min={0}
                    className="wip-input"
                    placeholder={tr("none")}
                    defaultValue={list.wipLimit ?? ""}
                    onChange={(e) => {
                      const n = parseInt(e.target.value, 10);
                      updateList(list.id, { wipLimit: Number.isFinite(n) && n > 0 ? n : null });
                    }}
                  />
                </label>
                )}
                <MenuItem icon={<Archive size={14} />} onClick={() => (archiveList(list), close())}>
                  {tr("Archive bucket")}
                </MenuItem>
                <MenuItem
                  danger
                  icon={<Trash2 size={14} />}
                  onClick={() => {
                    close();
                    void deleteListAction(list);
                  }}
                >
                  {tr("Delete bucket")}
                </MenuItem>
              </div>
            )}
          </Popover>
        )}
      </div>
      <div ref={setDropRef} className="column-body">
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          {ids.map((id) =>
            cardsById[id] ? (
              <SortableCard
                key={id}
                card={cardsById[id]}
                board={board}
                disabled={!canDrag}
                bucketName={groupBy !== "bucket" ? listNames[cardsById[id].listId] : undefined}
              />
            ) : null,
          )}
        </SortableContext>
      </div>
      {group.patch && lists.length > 0 && <AddCard group={group} lists={lists} />}
      {displayOpen && list && <BucketDisplayDialog list={list} board={board} onClose={() => setDisplayOpen(false)} />}
      {rulesOpen && list && <BucketRulesDialog list={list} board={board} onClose={() => setRulesOpen(false)} />}
      {completed.length > 0 && (
        <CompletedSection
          boardId={board.id}
          groupId={group.id}
          cards={completed}
          board={board}
          bucketName={(c) => (groupBy !== "bucket" ? listNames[c.listId] : undefined)}
        />
      )}
    </div>
  );
}

/** Stable empty value: a fresh [] in a selector re-renders forever. */
const NONE_EXPANDED: string[] = [];

function SortMenu({ list, lists, children }: { list: List; lists: List[]; children: (toggle: () => void) => React.ReactNode }) {
  const updateList = useStore((s) => s.updateList);
  return (
    <Popover align="right" trigger={(_, t) => children(t)}>
      {(close) => (
        <div className="menu sort-menu">
          <span className="menu-heading">{trx("Sort cards in “{title}”", { title: list.title })}</span>
          {SORT_MODES.map((m) => (
            <button
              key={m.id}
              className="menu-item"
              onClick={() => {
                updateList(list.id, { sort: m.id, sortDesc: false });
                close();
              }}
            >
              <span className="ctx-icon">{list.sort === m.id && <Check size={14} />}</span>
              <span className="grow">
                {m.name}
                <small className="muted"> · {m.hint}</small>
              </span>
            </button>
          ))}
          {list.sort !== "custom" && (
            <label className="menu-item">
              <input type="checkbox" checked={list.sortDesc} onChange={(e) => updateList(list.id, { sortDesc: e.target.checked })} />
              <span>{tr("Reverse order")}</span>
            </label>
          )}
          <div className="ctx-sep" />
          <button
            className="menu-item"
            onClick={() => {
              for (const l of lists) if (l.id !== list.id) updateList(l.id, { sort: list.sort, sortDesc: list.sortDesc });
              close();
            }}
          >
            <span className="ctx-icon" />
            <span>{tr("Use this sort for every bucket on the board")}</span>
          </button>
          <p className="muted small sort-note">
            {tr("Sorting only changes how cards are shown. Your custom order is kept and comes back when you pick Custom order.")}
          </p>
        </div>
      )}
    </Popover>
  );
}

function CompletedSection({
  boardId,
  groupId,
  cards,
  board,
  bucketName,
}: {
  boardId: ID;
  groupId: string;
  cards: Card[];
  board: Board;
  bucketName: (c: Card) => string | undefined;
}) {
  const expanded = useStore((s) => s.data.ui[boardId]?.showCompleted ?? NONE_EXPANDED);
  const setBoardUi = useStore((s) => s.setBoardUi);
  const open = expanded.includes(groupId);
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} className={`completed-section ${open ? "open" : ""}`}>
      <button
        className="completed-toggle"
        onClick={() => {
          setBoardUi(boardId, { showCompleted: open ? expanded.filter((x) => x !== groupId) : [...expanded, groupId] });
          // Opened at the bottom of a long bucket: bring the cards into view.
          if (!open) requestAnimationFrame(() => ref.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
        }}
      >
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        {open ? tr("Hide completed") : tr("Show completed")}
        <span className="count">{cards.length}</span>
      </button>
      {open && (
        <div className="completed-cards">
          {cards.map((c) => (
            <CardTile key={c.id} card={c} board={board} bucketName={bucketName(c)} />
          ))}
        </div>
      )}
    </div>
  );
}

function SortableCard({ card, board, disabled, bucketName }: { card: Card; board: Board; disabled: boolean; bucketName?: string }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    data: { type: "card" },
    disabled,
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.35 : 1 }}
      {...listeners}
      tabIndex={-1}
    >
      {/* No button role here (dnd-kit's default): the card holds buttons of its own. The tile says what it is. */}
      <CardTile card={card} board={board} bucketName={bucketName} dragHelp={disabled ? undefined : attributes["aria-describedby"]} />
    </div>
  );
}

function AddCard({ group, lists }: { group: Group; lists: List[] }) {
  const createCard = useStore((s) => s.createCard);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const { when, chip } = useWhen(title);
  const submit = () => {
    if (!title.trim()) return;
    const w = withWhen(title, when);
    createCard(group.list?.id ?? lists[0].id, w.title, { ...group.patch!(null), ...w.extra });
    setTitle("");
  };
  const templates = useStore((s) => s.data.templates);
  if (!open)
    return (
      <div className="add-card-row">
        <button className="add-card-btn" onClick={() => setOpen(true)}>
          <Plus size={15} />{" "}{tr("Add card")}
        </button>
        {templates.length > 0 && (
          <Popover
            align="right"
            trigger={(_, t) => (
              <button className="icon-btn" title={tr("New card from template")} onClick={t}>
                <LayoutTemplate size={15} />
              </button>
            )}
          >
            {(close) => (
              <div className="menu">
                <span className="menu-heading">{tr("New from template")}</span>
                {templates.map((t) => (
                  <MenuItem
                    key={t.id}
                    icon={<LayoutTemplate size={14} />}
                    onClick={() => {
                      close();
                      const id = useStore.getState().createFromTemplate(t.id, group.list?.id ?? lists[0].id, group.patch!(null));
                      useStore.getState().openCard(id);
                    }}
                  >
                    {t.name}
                  </MenuItem>
                ))}
              </div>
            )}
          </Popover>
        )}
      </div>
    );
  return (
    <div className="add-card-form">
      <textarea
        autoFocus
        rows={2}
        placeholder={tr("Card title… (Enter to add, Esc to close)")}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          }
          if (e.key === "Escape") {
            e.currentTarget.value = ""; // so the blur that follows doesn't save
            setTitle("");
            setOpen(false);
          }
        }}
        // Clicking away keeps what was typed (Esc or × cancels).
        onBlur={(e) => {
          if (e.currentTarget.value.trim()) submit();
          setOpen(false);
        }}
      />
      {chip}
      <div className="row gap">
        <button className="btn primary sm" onMouseDown={(e) => e.preventDefault()} onClick={submit}>
          {tr("Add card")}
        </button>
        <button
          className="icon-btn"
          title={tr("Cancel")}
          onMouseDown={(e) => {
            e.preventDefault();
            setTitle("");
            setOpen(false);
          }}
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
}

function AddList({ boardId }: { boardId: ID }) {
  const createList = useStore((s) => s.createList);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const phone = useIsPhone();
  const justAdded = useRef(false);
  if (!open)
    return (
      <button className="add-list-btn" onClick={() => setOpen(true)}>
        <Plus size={16} />{" "}{tr("Add bucket")}
      </button>
    );
  const submit = () => {
    if (title.trim()) {
      const id = createList(boardId, title.trim());
      // Show the new bucket. Phones show one bucket at a time, so close the box and land on it;
      // bigger screens keep the box open for the next one, right beside it.
      if (phone) {
        justAdded.current = true; // the blur from closing the box mustn't add it twice
        setOpen(false);
      }
      requestAnimationFrame(() =>
        document.querySelector(`[data-list-id="${id}"]`)?.scrollIntoView({ behavior: "smooth", inline: phone ? "center" : "nearest", block: "nearest" }),
      );
    }
    setTitle("");
  };
  return (
    <div className="column add-list-form">
      <input
        autoFocus
        placeholder={tr("Bucket name")}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit();
          if (e.key === "Escape") {
            e.currentTarget.value = ""; // so the blur that follows doesn't save
            setTitle("");
            setOpen(false);
          }
        }}
        // Clicking away keeps what was typed (Esc or × cancels).
        onBlur={(e) => {
          if (e.currentTarget.value.trim() && !justAdded.current) submit();
          justAdded.current = false;
          setOpen(false);
        }}
      />
      <div className="row gap">
        <button className="btn primary sm" onMouseDown={(e) => e.preventDefault()} onClick={submit}>
          {tr("Add")}
        </button>
        <button
          className="icon-btn"
          title={tr("Cancel")}
          onMouseDown={(e) => {
            e.preventDefault();
            setTitle("");
            setOpen(false);
          }}
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
}

const approverNames = (l: List, b: Board) => (b.members ?? []).filter((m) => m.role === "owner" || l.approvers?.includes(m.userId)).map((m) => m.displayName).join(", ");

const hasRules = (l: List) =>
  !!(
    l.autoProgress || l.newPriority || l.newLabelIds?.length || l.arriveLabelIds?.length || l.newTemplateId || l.arriveDueDays != null ||
    l.arriveAssignees?.length || l.arriveMyDay || l.checkedComplete || l.checkedMoveTo || l.archiveAfterDays != null ||
    l.lateMoveTo || l.latePriority || l.autoAssign || l.doneMoveTo
  );

/** Rules that can act on cards already in a bucket ("Apply to the cards already here"). */
const appliesToCardsHere = (l: List) =>
  !!(l.autoProgress || l.arriveLabelIds?.length || l.arriveDueDays != null || l.arriveAssignees?.length || l.arriveMyDay ||
    l.checkedComplete || l.checkedMoveTo || l.lateMoveTo || l.latePriority);

/** What a bucket's rules do, one line each, for the tooltip on its header. */
function rulesSummary(l: List, lists: Record<ID, List>, templates: { id: ID; name: string }[], board?: Board): string {
  const to = (id?: ID | null) => (id && lists[id]?.title) || tr("another bucket");
  const n = (x?: unknown[]) => x?.length ?? 0;
  const lines = [
    l.newTemplateId && tr("New cards start from \"{n}\"", { n: templates.find((t) => t.id === l.newTemplateId)?.name ?? tr("a template") }),
    n(l.newLabelIds) && tr("New cards get labels"),
    l.newPriority && tr("New cards get {name} priority", { name: priorityMeta(l.newPriority, board).name }),
    l.autoAssign && tr("Cards with no one go to whoever has the most room (Auto-assign)"),
    l.autoProgress && tr("Cards here are set to {n}", { n: PROGRESS.find((p) => p.id === l.autoProgress)?.name ?? "" }),
    n(l.arriveLabelIds) && tr("Cards here get labels"),
    l.arriveDueDays != null && tr("Cards here get a due date"),
    n(l.arriveAssignees) && tr("Cards here are assigned to {arriveAssignees}", { arriveAssignees: l.arriveAssignees!.join(", ") }),
    l.arriveMyDay && tr("Cards here go on My Day"),
    (l.checkedComplete || l.checkedMoveTo) &&
      tr("A finished checklist {filter}", { filter: [l.checkedComplete && tr("completes the card"), l.checkedMoveTo && tr("moves it to {to}", { to: to(l.checkedMoveTo) })].filter(Boolean).join(tr(" and ")) }),
    l.doneMoveTo &&
      (l.doneStaysOpen ? tr("Marking a card complete moves it to {to} instead", { to: to(l.doneMoveTo) }) : tr("Completed cards move to {to}", { to: to(l.doneMoveTo) })),
    (l.lateMoveTo || l.latePriority) &&
      tr("Late cards {filter}", { filter: [l.lateMoveTo && tr("move to {to}", { to: to(l.lateMoveTo) }), l.latePriority && tr("get {name} priority", { name: priorityMeta(l.latePriority, board).name })].filter(Boolean).join(tr(" and ")) }),
    l.archiveAfterDays != null && tr("Completed cards are archived after {n}", { n: l.archiveAfterDays === 1 ? tr("a day") : `${l.archiveAfterDays} days` }),
  ].filter(Boolean);
  return tr("Bucket rules (click to change):\n{map}", { map: lines.map((x) => `• ${x}`).join("\n") });
}

/** Every rule switched off (for "Turn off all rules"). */
const NO_RULES: Partial<List> = {
  autoProgress: null, newPriority: null, newLabelIds: undefined, arriveLabelIds: undefined, newTemplateId: null, arriveDueDays: null,
  arriveAssignees: undefined, arriveMyDay: undefined, checkedComplete: undefined, checkedMoveTo: null, archiveAfterDays: null,
  lateMoveTo: null, latePriority: null, autoAssign: undefined, doneMoveTo: null, doneStaysOpen: undefined,
};

const DUE_CHOICES = [0, 1, 2, 3, 7, 14];
const ARCHIVE_CHOICES = [1, 3, 7, 14, 30];
const inDays = (n: number) => (n === 0 ? tr("Today") : n === 1 ? tr("Tomorrow") : n === 7 ? tr("In a week") : n === 14 ? tr("In 2 weeks") : tr("In {n} days", { n }));

/** Labels a bucket rule adds, with a picker to change them. */
function RuleLabels({ board, ids, onChange }: { board: Board; ids: ID[]; onChange: (ids: ID[]) => void }) {
  const shown = board.labels.filter((l) => ids.includes(l.id));
  return (
    <div className="row wrap gap-sm">
      {shown.map((l) => (
        <span key={l.id} className="label-pill lg" style={{ background: l.color }}>
          {l.name || tr("Unnamed")}
          <button title={tr("Remove label")} onClick={() => onChange(ids.filter((x) => x !== l.id))}>
            <X size={11} />
          </button>
        </span>
      ))}
      <Popover
        trigger={(_, toggle) => (
          <button className="label-toggle add" onClick={toggle}>
            <Plus size={13} /> {shown.length ? "" : tr("Add label")}
          </button>
        )}
      >
        {() => <LabelPicker board={board} selected={ids} onToggle={(id, on) => onChange(on ? [...new Set([...ids, id])] : ids.filter((x) => x !== id))} />}
      </Popover>
    </div>
  );
}

/** What happens to cards made in, or moved into, a bucket. */
function BucketRulesDialog({ list, board, onClose }: { list: List; board: Board; onClose: () => void }) {
  const updateList = useStore((s) => s.updateList);
  // Read the live board so labels made in the picker show up straight away.
  const liveBoard = useStore((s) => s.data.boards[board.id]) ?? board;
  const templates = useStore((s) => s.data.templates);
  const people = useStore(useShallow((s) => boardPeople(s.data, board.id)));
  const allLists = useStore((s) => s.data.lists);
  const otherLists = Object.values(allLists).filter((l) => l.boardId === board.id && !l.archived && l.id !== list.id).sort(byOrder);
  const ids = (x?: ID[]) => x ?? [];
  const setIds = (key: "newLabelIds" | "arriveLabelIds") => (v: ID[]) => updateList(list.id, { [key]: v.length ? v : undefined });
  const assigned = list.arriveAssignees ?? [];
  const num = (v: string) => (v === "" ? null : Number(v));
  const cardsHere = useStore((s) => s.data.cards);
  const here = Object.values(cardsHere).filter((c) => c.listId === list.id && !c.archived && !c.skipRules).length;
  const applyHere = () => {
    const { applyBucketRules, toast } = useStore.getState();
    const n = applyBucketRules(list.id);
    toast(n ? (n === 1 ? tr("Bucket rules changed 1 card") : tr("Bucket rules changed {n} cards", { n })) : tr("Those cards already follow these rules"), { undo: n > 0 });
  };
  return (
    <Modal onClose={onClose} width={520} className="customize">
      <header className="customize-head">
        <h2>{trx("Rules for “{title}”", { title: list.title })}</h2>
        <button className="icon-btn" title={tr("Close")} aria-label={tr("Close")} onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <div className="customize-body bucket-rules">
        <section>
          <h4>{tr("When a card is made here")}</h4>
          <p className="muted small">{tr("Useful for marking where a card started, even after it moves on.")}</p>
          <div className="rule-row">
            <span>{tr("Add labels")}</span>
            <RuleLabels board={liveBoard} ids={ids(list.newLabelIds)} onChange={setIds("newLabelIds")} />
          </div>
          <label className="rule-row">
            <span>{tr("Set priority")}</span>
            <select value={list.newPriority ?? ""} onChange={(e) => updateList(list.id, { newPriority: (e.target.value || null) as Priority | null })}>
              <option value="">{tr("(unchanged)")}</option>
              {priorityList(board).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="rule-row">
            <span>{tr("Start from")}</span>
            {templates.length ? (
              <select value={list.newTemplateId ?? ""} onChange={(e) => updateList(list.id, { newTemplateId: e.target.value || null })}>
                <option value="">{tr("(a blank card)")}</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {trx("Template: {name}", { name: t.name })}
                  </option>
                ))}
              </select>
            ) : (
              <span className="muted small">{tr("a template, once you have one (a card's menu → Save as template)")}</span>
            )}
          </label>
        </section>
        <section>
          <h4>{tr("When a card is moved or made here")}</h4>
          <label className="rule-row">
            <span>{tr("Set progress")}</span>
            <select value={list.autoProgress ?? ""} onChange={(e) => updateList(list.id, { autoProgress: (e.target.value || null) as Progress | null })}>
              <option value="">{tr("(unchanged)")}</option>
              {PROGRESS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="rule-row">
            <span>{tr("Add labels")}</span>
            <RuleLabels board={liveBoard} ids={ids(list.arriveLabelIds)} onChange={setIds("arriveLabelIds")} />
          </div>
          <label className="rule-row">
            <span>{tr("Due date")}</span>
            <select value={list.arriveDueDays ?? ""} onChange={(e) => updateList(list.id, { arriveDueDays: num(e.target.value) })}>
              <option value="">{tr("(unchanged)")}</option>
              {DUE_CHOICES.map((n) => (
                <option key={n} value={n}>
                  {trx("{inDays}, if it has none", { inDays: inDays(n) })}
                </option>
              ))}
            </select>
          </label>
          {people.length > 0 && (
            <div className="rule-row">
              <span>{tr("Assign")}</span>
              <div className="row wrap gap-sm">
                {people.map((p) => (
                  <button
                    key={p}
                    className={`chip toggle ${assigned.includes(p) ? "on" : ""}`}
                    aria-pressed={assigned.includes(p)}
                    onClick={() => {
                      const next = assigned.includes(p) ? assigned.filter((x) => x !== p) : [...assigned, p];
                      updateList(list.id, { arriveAssignees: next.length ? next : undefined });
                    }}
                  >
                    <Avatar name={p} size={18} /> {p}
                  </button>
                ))}
              </div>
            </div>
          )}
          <label className="rule-row">
            <span>{tr("My Day")}</span>
            <input type="checkbox" checked={!!list.arriveMyDay} onChange={(e) => updateList(list.id, { arriveMyDay: e.target.checked || undefined })} />
            <span className="muted small">{tr("Add it to today's My Day")}</span>
          </label>
        </section>
        <section>
          <h4>{tr("When every checklist item on a card here is ticked")}</h4>
          <label className="rule-row">
            <span>{tr("Complete it")}</span>
            <input type="checkbox" checked={!!list.checkedComplete} onChange={(e) => updateList(list.id, { checkedComplete: e.target.checked || undefined })} />
          </label>
          <label className="rule-row">
            <span>{tr("Move it to")}</span>
            <select value={list.checkedMoveTo ?? ""} onChange={(e) => updateList(list.id, { checkedMoveTo: e.target.value || null })}>
              <option value="">{tr("(stays here)")}</option>
              {otherLists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}
                </option>
              ))}
            </select>
          </label>
        </section>
        <section>
          <h4>{tr("When a card here is marked complete")}</h4>
          <label className="rule-row">
            <span>{tr("Move it to")}</span>
            <select value={list.doneMoveTo ?? ""} onChange={(e) => updateList(list.id, { doneMoveTo: e.target.value || null })}>
              <option value="">{tr("(stays here)")}</option>
              {otherLists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}
                </option>
              ))}
            </select>
          </label>
          {list.doneMoveTo && (
            <label className="rule-row">
              <span>{tr("Instead of completing")}</span>
              <input type="checkbox" checked={!!list.doneStaysOpen} onChange={(e) => updateList(list.id, { doneStaysOpen: e.target.checked || undefined })} />
              <span className="muted small">{tr("It stays open, for example to wait in a Review bucket")}</span>
            </label>
          )}
        </section>
        <section>
          <h4>{tr("When a card here is past its due date")}</h4>
          <p className="muted small">{tr("Checked when Zomello opens and then every hour. Completed cards are left alone.")}</p>
          <label className="rule-row">
            <span>{tr("Move it to")}</span>
            <select value={list.lateMoveTo ?? ""} onChange={(e) => updateList(list.id, { lateMoveTo: e.target.value || null })}>
              <option value="">{tr("(stays here)")}</option>
              {otherLists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}
                </option>
              ))}
            </select>
          </label>
          <label className="rule-row">
            <span>{tr("Set priority")}</span>
            <select value={list.latePriority ?? ""} onChange={(e) => updateList(list.id, { latePriority: (e.target.value || null) as Priority | null })}>
              <option value="">{tr("(unchanged)")}</option>
              {priorityList(board).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </section>
        <AutoAssignRule list={list} board={liveBoard} />
        {isServer && ownsBoard(liveBoard) && (liveBoard.members?.length ?? 0) > 1 && (
          <section>
            <h4>{tr("Who can move cards in")}</h4>
            <p className="muted small">{tr("Pick people to keep this bucket for them, for example an Approved bucket. You always can. With no one picked, everyone who can edit can.")}</p>
            <div className="row wrap gap-sm">
              {liveBoard.members!.filter((m) => m.role !== "owner").map((m) => {
                const on = !!list.approvers?.includes(m.userId);
                return (
                  <button
                    key={m.userId}
                    className={`chip toggle ${on ? "on" : ""}`}
                    aria-pressed={on}
                    onClick={() => updateList(list.id, { approvers: on ? list.approvers!.filter((x) => x !== m.userId) : [...(list.approvers ?? []), m.userId] })}
                  >
                    <Avatar name={m.displayName} size={18} /> {m.displayName}
                  </button>
                );
              })}
            </div>
          </section>
        )}
        <section>
          <h4>{tr("Tidy up")}</h4>
          <label className="rule-row">
            <span>{tr("Archive")}</span>
            <select value={list.archiveAfterDays ?? ""} onChange={(e) => updateList(list.id, { archiveAfterDays: num(e.target.value) })}>
              <option value="">{tr("(never)")}</option>
              {ARCHIVE_CHOICES.map((n) => (
                <option key={n} value={n}>
                  {tr("Completed cards after")}{" "}{n === 1 ? tr("a day") : tr("{n} days", { n })}
                </option>
              ))}
            </select>
          </label>
          {list.archiveAfterDays != null && <p className="muted small">{tr("Archived cards stay in the board's Archive, where you can restore them.")}</p>}
        </section>
        {appliesToCardsHere(list) && here > 0 && (
          <section>
            <h4>{tr("Cards already here")}</h4>
            <p className="muted small">
              
              {here === 1 ? tr("Rules act on cards as they arrive. To give the card already in “{title}” the same treatment, apply them now.", { title: list.title }) : tr("Rules act on cards as they arrive. To give the {here} cards already in “{title}” the same treatment, apply them now.", { here, title: list.title })}
            </p>
            <button className="btn sm" onClick={applyHere}>
              
              {here === 1 ? tr("Apply to the card already here") : tr("Apply to the {here} cards already here", { here })}
            </button>
          </section>
        )}
        {hasRules(list) && (
          <button className="btn sm ghost" onClick={() => updateList(list.id, NO_RULES)}>
            {tr("Turn off all rules")}
          </button>
        )}
      </div>
    </Modal>
  );
}

/**
 * Bucket rules > Auto-assign: the rule itself, and (for the whole board) who it may pick and how much
 * each person can carry. See src/assign.ts.
 */
function AutoAssignRule({ list, board }: { list: List; board: Board }) {
  const updateList = useStore((s) => s.updateList);
  const people = useStore(useShallow((s) => boardPeople(s.data, board.id)));
  const cap = board.capacity ?? {};
  const setCap = (person: string, c: { points: number; maxCard?: number } | null) => {
    const next = { ...cap };
    if (c) next[person] = c;
    else delete next[person];
    useStore.getState().updateBoard(board.id, { capacity: Object.keys(next).length ? next : undefined });
  };
  return (
    <section>
      <h4>{tr("Auto-assign")}</h4>
      <label className="check-row">
        <input type="checkbox" checked={!!list.autoAssign} onChange={(e) => updateList(list.id, { autoAssign: e.target.checked || undefined })} />
        {tr("Give cards that arrive here with no one to whoever has the most room")}
      </label>
      <p className="muted small">
        {tr("Most important first. A card's effort (in the card window) is how much room it takes. When nobody has room, it waits its turn and goes out as soon as someone does.")}
      </p>
      <h5>{tr("Who it can pick on this board")}</h5>
      <div className="capacity-rows">
        {people.map((p) => {
          const c = cap[p];
          return (
            <div key={p} className="capacity-row">
              <label className="check-row grow">
                <input type="checkbox" checked={!!c} onChange={(e) => setCap(p, e.target.checked ? { points: 8 } : null)} />
                <Avatar name={p} size={20} /> {p}
              </label>
              {c && (
                <>
                  <label className="small">
                    {tr("Can carry")}{" "}
                    <input type="number" min={1} max={999} value={c.points} onChange={(e) => setCap(p, { ...c, points: Math.max(1, Number(e.target.value) || 1) })} />{" "}{tr("points")}
                  </label>
                  <label className="small">
                    {tr("Biggest card")}{" "}
                    <select value={c.maxCard ?? ""} onChange={(e) => setCap(p, { ...c, maxCard: e.target.value ? Number(e.target.value) : undefined })}>
                      <option value="">{tr("any")}</option>
                      {EFFORTS.map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Per-bucket overrides of the board's "Show on cards" settings. */
function BucketDisplayDialog({ list, board, onClose }: { list: List; board: Board; onClose: () => void }) {
  const updateList = useStore((s) => s.updateList);
  const set = (key: BadgeKey, mode: BadgeMode | null) => {
    const next = { ...(list.badges ?? {}) };
    if (mode === null) delete next[key];
    else next[key] = mode;
    updateList(list.id, { badges: Object.keys(next).length ? next : undefined });
  };
  const label = (m: BadgeMode) => (m === "off" ? tr("Hidden") : m === "icon" ? tr("Icon") : tr("Details"));
  return (
    <Modal onClose={onClose} width={560} className="customize">
      <header className="customize-head">
        <h2>{trx("Card display in “{title}”", { title: list.title })}</h2>
        <button className="icon-btn" title={tr("Close")} aria-label={tr("Close")} onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <div className="customize-body">
        <p className="muted small">
          {tr("Overrides the board's settings for cards in this bucket only. “Board” follows the board (currently shown in brackets).")}
        </p>
        <div className="badge-modes">
          {BADGES.map((b) => {
            const own = list.badges?.[b.key];
            return (
              <div key={b.key} className="badge-mode-row">
                <span className="grow">{b.name}</span>
                <div className="seg">
                  <button className={!own ? "active" : ""} onClick={() => set(b.key, null)}>
                    {trx("Board ({label})", { label: label(board.display.badges[b.key] ?? "off") })}
                  </button>
                  {(["off", "icon", "full"] as BadgeMode[]).map((m) => (
                    <button key={m} className={own === m ? "active" : ""} onClick={() => set(b.key, m)}>
                      {label(m)}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <div className="badge-mode-row">
          <span className="grow">{tr("Ticked checklist items")}</span>
          <div className="seg">
            <button className={list.hideChecked === undefined ? "active" : ""} onClick={() => updateList(list.id, { hideChecked: undefined })}>
              {tr("Board (")}{board.display.hideChecked ? tr("Hidden") : tr("Shown")})
            </button>
            <button className={list.hideChecked === false ? "active" : ""} onClick={() => updateList(list.id, { hideChecked: false })}>
              {tr("Shown")}
            </button>
            <button className={list.hideChecked === true ? "active" : ""} onClick={() => updateList(list.id, { hideChecked: true })}>
              {tr("Hidden")}
            </button>
          </div>
        </div>
        {list.badges && (
          <button className="btn sm ghost" onClick={() => updateList(list.id, { badges: undefined })}>
            {tr("Use the board's settings for everything")}
          </button>
        )}
      </div>
    </Modal>
  );
}
