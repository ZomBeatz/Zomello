import { useState } from "react";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { Flag, Play, Plus, Timer, Trash2 } from "lucide-react";
import { activeSprint, addSprint, deleteSprint, finishSprint, openSprints, updateSprint } from "../sprints";
import { useBoardUi, useStore } from "../store";
import type { Board } from "../types";
import { todayISO } from "../utils";
import { ask, CommitInput, Popover } from "./ui";
import { tr, trx } from "../i18n";

/** Above the board: the running sprint, how far along it is, and planning the next one. */
export function SprintBar({ board }: { board: Board }) {
  const cards = useStore((s) => s.data.cards);
  const ui = useBoardUi(board.id);
  const [busy, setBusy] = useState(false);
  const now = activeSprint(board);
  const open = openSprints(board);
  const inSprint = now ? Object.values(cards).filter((c) => c.boardId === board.id && c.sprintId === now.id && !c.archived) : [];
  const done = inSprint.filter((c) => c.progress === "completed").length;
  const left = now ? differenceInCalendarDays(parseISO(now.end), parseISO(todayISO())) : 0;
  const { setFilter, toast } = useStore.getState();
  return (
    <div className="sprint-bar">
      <Timer size={15} />
      {now ? (
        <>
          <b className="ellipsis">{now.name}</b>
          <span className="muted small">{left < 0 ? tr("past its end date") : left === 0 ? tr("last day") : left === 1 ? tr("1 day left") : tr("{n} days left", { n: left })}</span>
          <progress max={inSprint.length || 1} value={done} aria-label={tr("Finished cards")} />
          <span className="small">{trx("{done} of {total} done", { done, total: inSprint.length })}</span>
        </>
      ) : (
        <span className="muted small">{tr("No sprint running")}</span>
      )}
      <select
        aria-label={tr("Show cards from")}
        value={ui.filter.sprint ?? ""}
        onChange={(e) => setFilter(board.id, { sprint: e.target.value || null })}
      >
        <option value="">{tr("All cards")}</option>
        {(board.sprints ?? []).map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
        <option value="none">{tr("Not in a sprint")}</option>
      </select>
      <span className="grow" />
      {now && (
        <button
          className="btn sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const next = open.find((s) => s.state === "planned");
            const rest = inSprint.length - done;
            const what = !rest ? "" : next ? tr("Unfinished cards ({n}) move to {name}.", { n: rest, name: next.name }) : tr("Unfinished cards ({n}) stay on the board, outside any sprint.", { n: rest });
            if (await ask(`${tr("Finish {name}?", { name: now.name })} ${what}`.trim(), { okText: tr("Finish sprint") })) {
              finishSprint(board, now.id);
              if (ui.filter.sprint === now.id) setFilter(board.id, { sprint: null });
              toast(tr("{name} finished: {done} of {total} done", { name: now.name, done, total: inSprint.length }));
            }
            setBusy(false);
          }}
        >
          <Flag size={14} /> {tr("Finish sprint")}
        </button>
      )}
      <Popover
        align="right"
        trigger={(_, t) => (
          <button className="btn sm ghost" onClick={t}>
            {tr("Plan sprints")}
          </button>
        )}
      >
        {() => (
          <div className="menu sprint-plan">
            {open.map((s) => (
              <div key={s.id} className="sprint-row">
                <CommitInput value={s.name} aria-label={tr("Sprint name")} onCommit={(name) => name.trim() && updateSprint(board, s.id, { name: name.trim() })} />
                <span className="row gap-sm">
                  <input type="date" aria-label={tr("Start date")} value={s.start} max={s.end} onChange={(e) => e.target.value && updateSprint(board, s.id, { start: e.target.value })} />
                  <input type="date" aria-label={tr("End date")} value={s.end} min={s.start} onChange={(e) => e.target.value && updateSprint(board, s.id, { end: e.target.value })} />
                  {s.state === "planned" && !now && (
                    <button className="btn sm primary" onClick={() => updateSprint(board, s.id, { state: "active" })}>
                      <Play size={13} /> {tr("Start")}
                    </button>
                  )}
                  <button
                    className="icon-btn tiny"
                    title={tr("Delete this sprint (its cards stay)")}
                    aria-label={tr("Delete this sprint (its cards stay)")}
                    onClick={() => {
                      if (ui.filter.sprint === s.id) setFilter(board.id, { sprint: null });
                      deleteSprint(board, s.id);
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </span>
              </div>
            ))}
            <button className="btn sm" onClick={() => addSprint(board)}>
              <Plus size={14} /> {tr("New sprint")}
            </button>
            <p className="muted small">{tr("Put cards in a sprint from the card itself, or by right-clicking it.")}</p>
          </div>
        )}
      </Popover>
    </div>
  );
}
