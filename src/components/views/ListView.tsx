import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import type { Board, Card, List, Priority } from "../../types";
import { useStore } from "../../store";
import { checklistStats, dueStatus, prettyDateTime, priorityList, priorityRank, PROGRESS } from "../../utils";
import { Avatar, ProgressIcon } from "../ui";
import { openCardMenu } from "../ContextMenu";
import { useWhen, withWhen } from "../WhenChip";
import { setProgress, toggleDone } from "../../blocked";
import { tr } from "../../i18n";

type SortKey = "title" | "bucket" | "progress" | "priority" | "start" | "due" | "updated";
const PROG_RANK = { notStarted: 0, inProgress: 1, waiting: 2, onHold: 3, completed: 4 };

export function ListView({ board, lists, cards }: { board: Board; lists: List[]; cards: Card[] }) {
  const openCard = useStore((s) => s.openCard);
  const updateCard = useStore((s) => s.updateCard);
  const createCard = useStore((s) => s.createCard);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "bucket", dir: 1 });
  const [newTitle, setNewTitle] = useState("");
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
      <table className="table">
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
      </table>
      {rows.length === 0 && <p className="muted center pad">{tr("No tasks match.")}</p>}
    </div>
  );
}
