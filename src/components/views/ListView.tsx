import { useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import type { Board, Card, List, Priority } from "../../types";
import { useStore } from "../../store";
import { checklistStats, dueStatus, prettyDateTime, priorityList, priorityRank, PROGRESS } from "../../utils";
import { Avatar, ProgressIcon } from "../ui";
import { openCardMenu } from "../ContextMenu";
import { useWhen, withWhen } from "../WhenChip";
import { setProgress, toggleDone } from "../../blocked";
import { useIsPhone } from "../../mobile";
import { tr } from "../../i18n";
import { useSwipe } from "../../swipe";

type SortKey = "title" | "bucket" | "progress" | "priority" | "start" | "due" | "updated";
const PROG_RANK = { notStarted: 0, inProgress: 1, waiting: 2, onHold: 3, completed: 4 };

export function ListView({ board, lists, cards }: { board: Board; lists: List[]; cards: Card[] }) {
  const openCard = useStore((s) => s.openCard);
  const updateCard = useStore((s) => s.updateCard);
  const createCard = useStore((s) => s.createCard);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "bucket", dir: 1 });
  const [newTitle, setNewTitle] = useState("");
  const phone = useIsPhone();
  const { when, chip } = useWhen(newTitle);
  const listIdx = useMemo(() => Object.fromEntries(lists.map((l, i) => [l.id, i])), [lists]);
  const listName = useMemo(() => Object.fromEntries(lists.map((l) => [l.id, l.title])), [lists]);

  const rows = useMemo(() => {
    const val = (c: Card): string | number => {
      switch (sort.key) {
        case "title": return c.title.toLowerCase();
        case "bucket": return (listIdx[c.listId] ?? 999) * 1e6 + c.order;
        case "progress": return PROG_RANK[c.progress];
        case "priority": return priorityRank(c.priority, board);
        case "start": return c.startDate ?? "9999";
        case "due": return c.dueDate ?? "9999";
        case "updated": return -c.updatedAt;
      }
    };
    return [...cards].sort((a, b) => {
      const x = val(a), y = val(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [cards, sort, listIdx]);

  const Th = ({ k, children, w }: { k: SortKey; children: string; w?: number }) => (
    <th style={{ width: w }} onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? (-s.dir as 1 | -1) : 1 }))}>
      {children}
      {sort.key === k && (sort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
    </th>
  );

  return (
    <div className="list-view">
      {lists.length > 0 && (
        <div className="list-add">
          <Plus size={16} />
          <input
            aria-label={tr("Add a task")}
            placeholder={tr("Add a task to \"{title}\"… (Enter)", { title: lists[0].title })}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && newTitle.trim()) {
                const w = withWhen(newTitle, when);
                createCard(lists[0].id, w.title, w.extra);
                setNewTitle("");
              }
            }}
          />
          {chip}
        </div>
      )}
      {phone && rows.length > 0 && (
        <>
          <div className="phone-sort">
            <select aria-label={tr("Sort by")} value={sort.key} onChange={(e) => setSort({ key: e.target.value as SortKey, dir: 1 })}>
              {([["bucket", tr("Bucket")], ["title", tr("Task")], ["progress", tr("Progress")], ["priority", tr("Priority")], ["start", tr("Start")], ["due", tr("Due")], ["updated", tr("Recently updated")]] as [SortKey, string][]).map(([k, name]) => (
                <option key={k} value={k}>{tr("Sort by")}: {name}</option>
              ))}
            </select>
            <button className="icon-btn" aria-label={tr("Reverse the order")} title={tr("Reverse the order")} onClick={() => setSort((s) => ({ ...s, dir: -s.dir as 1 | -1 }))}>
              {sort.dir === 1 ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
            </button>
          </div>
          <ul className="phone-rows">
            {rows.map((c) => {
              const cl = checklistStats(c);
              const pri = priorityList(board).find((p) => p.id === c.priority);
              return (
                <PhoneRow key={c.id} done={c.progress === "completed"} onDone={() => toggleDone(c)} onMenu={(e) => openCardMenu(e, c.id)}>
                  <button
                    className="progress-toggle"
                    aria-label={`${c.progress === "completed" ? tr("Mark not complete") : tr("Mark complete")}: ${c.title}`}
                    onClick={() => toggleDone(c)}
                  >
                    <ProgressIcon progress={c.progress} />
                  </button>
                  <button className="phone-row" onClick={() => openCard(c.id)}>
                    <span className="title">{c.title}</span>
                    <span className="meta">
                      <span>{listName[c.listId] ?? tr("(archived)")}</span>
                      {c.dueDate && <span className={`due-text due-${dueStatus(c)}`}>{prettyDateTime(c.dueDate, c.dueTime)}</span>}
                      {pri && (board.priorities?.length || c.priority !== "medium") && (
                        <span className="row gap-sm">
                          <span className="dot" style={{ background: pri.color }} />
                          {pri.name}
                        </span>
                      )}
                      {cl.total > 0 && <span>{cl.done}/{cl.total}</span>}
                    </span>
                  </button>
                  <span className="card-avatars">
                    {c.assignees.slice(0, 2).map((a) => (
                      <Avatar key={a} name={a} size={22} />
                    ))}
                  </span>
                </PhoneRow>
              );
            })}
          </ul>
        </>
      )}
      {!phone && <table className="table">
        <thead>
          <tr>
            <th style={{ width: 36 }} />
            <Th k="title">{tr("Task")}</Th>
            <Th k="bucket" w={140}>{tr("Bucket")}</Th>
            <Th k="progress" w={130}>{tr("Progress")}</Th>
            <Th k="priority" w={120}>{tr("Priority")}</Th>
            <Th k="start" w={100}>{tr("Start")}</Th>
            <Th k="due" w={100}>{tr("Due")}</Th>
            <th style={{ width: 90 }}>{tr("Assigned")}</th>
            <th style={{ width: 160 }}>{tr("Labels")}</th>
            <th style={{ width: 70 }}>{tr("Checklist")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const cl = checklistStats(c);
            return (
              <tr key={c.id} onClick={() => openCard(c.id)} onContextMenu={(e) => openCardMenu(e, c.id)} className={c.progress === "completed" ? "done" : ""}>
                <td>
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
                </td>
                <td className="title-cell">{c.title}</td>
                <td>
                  <select
                    value={c.listId}
                    aria-label={`${tr("Bucket")}: ${c.title}`}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateCard(c.id, { listId: e.target.value })}
                  >
                    {lists.map((l) => (
                      <option key={l.id} value={l.id}>{l.title}</option>
                    ))}
                    {!listName[c.listId] && <option value={c.listId}>{tr("(archived)")}</option>}
                  </select>
                </td>
                <td>
                  <select
                    value={c.progress}
                    aria-label={`${tr("Progress")}: ${c.title}`}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setProgress(c.id, e.target.value as Card["progress"])}
                  >
                    {PROGRESS.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <select
                    value={c.priority}
                    aria-label={`${tr("Priority")}: ${c.title}`}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateCard(c.id, { priority: e.target.value as Priority })}
                  >
                    {priorityList(board).map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </td>
                <td className="muted">{c.startDate ? prettyDateTime(c.startDate, c.startTime) : ""}</td>
                <td className={`due-text due-${dueStatus(c)}`}>{c.dueDate ? prettyDateTime(c.dueDate, c.dueTime) : ""}</td>
                <td>
                  <span className="card-avatars">
                    {c.assignees.map((a) => (
                      <Avatar key={a} name={a} size={22} />
                    ))}
                  </span>
                </td>
                <td>
                  <div className="card-labels">
                    {board.labels
                      .filter((l) => c.labelIds.includes(l.id))
                      .map((l) => (
                        <span key={l.id} className="label-pill" style={{ background: l.color }}>{l.name}</span>
                      ))}
                  </div>
                </td>
                <td className="muted">{cl.total ? `${cl.done}/${cl.total}` : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>}
      {rows.length === 0 && <p className="muted center pad">{tr("No tasks match.")}</p>}
    </div>
  );
}

/**
 * A card's row in the phone list. Swipe right to mark it complete (or not), left for its menu; press and hold
 * works too. The row follows the finger and shows what letting go will do.
 */
function PhoneRow({ done, onDone, onMenu, children }: { done: boolean; onDone: () => void; onMenu: (e: React.MouseEvent) => void; children: React.ReactNode }) {
  const [dx, setDx] = useState(0);
  const ref = useRef<HTMLLIElement>(null);
  const swipe = useSwipe({
    onMove: setDx,
    onRight: onDone,
    onLeft: () => {
      const r = ref.current?.getBoundingClientRect();
      const at = { clientX: (r?.right ?? 0) - 24, clientY: (r?.top ?? 0) + 24, preventDefault() {}, stopPropagation() {} };
      onMenu(at as unknown as React.MouseEvent);
    },
  });
  const shown = Math.max(-96, Math.min(96, dx));
  return (
    <li ref={ref} className={`${done ? "done" : ""} ${shown >= 60 ? "swipe-done" : shown <= -60 ? "swipe-menu" : ""}`} onContextMenu={onMenu} {...swipe}>
      <div className="phone-row-inner" style={shown ? { transform: `translateX(${shown}px)` } : undefined}>
        {children}
      </div>
    </li>
  );
}
