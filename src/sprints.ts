import { useStore } from "./store";
import type { Board, Card, ID, Sprint } from "./types";
import { addDays, parseISO } from "date-fns";
import { toISO, todayISO, uid } from "./utils";
import { tr } from "./i18n";

/** Sprints (Settings > Features, off at first): a short stretch of work with its own cards. One runs at a time per board. */

export const activeSprint = (b?: Board) => b?.sprints?.find((s) => s.state === "active");
/** Sprints a card can be put in. */
export const openSprints = (b?: Board) => (b?.sprints ?? []).filter((s) => s.state !== "done");
export const sprintName = (b: Board | undefined, id?: ID | null) => b?.sprints?.find((s) => s.id === id)?.name;

const save = (boardId: ID, sprints: Sprint[]) => useStore.getState().updateBoard(boardId, { sprints: sprints.length ? sprints : undefined });

export function addSprint(board: Board): ID {
  const all = board.sprints ?? [];
  const last = all.at(-1);
  const start = last && last.end >= todayISO() ? toISO(addDays(parseISO(last.end), 1)) : todayISO();
  const s: Sprint = { id: uid(), name: tr("Sprint {n}", { n: all.length + 1 }), start, end: toISO(addDays(parseISO(start), 13)), state: "planned" };
  save(board.id, [...all, s]);
  return s.id;
}

export const updateSprint = (board: Board, id: ID, patch: Partial<Sprint>) =>
  save(board.id, (board.sprints ?? []).map((s) => (s.id === id ? { ...s, ...patch } : s)));

export function deleteSprint(board: Board, id: ID) {
  moveCards(board.id, id, null, () => true);
  save(board.id, (board.sprints ?? []).filter((s) => s.id !== id));
}

const moveCards = (boardId: ID, from: ID, to: ID | null, which: (c: Card) => boolean) => {
  const st = useStore.getState();
  for (const c of Object.values(st.data.cards)) if (c.boardId === boardId && c.sprintId === from && which(c)) st.updateCard(c.id, { sprintId: to });
};

/** Unfinished cards go to the next planned sprint, or back out of sprints when there's none. */
export function finishSprint(board: Board, id: ID): Sprint | undefined {
  const next = board.sprints?.find((s) => s.state === "planned");
  moveCards(board.id, id, next?.id ?? null, (c) => c.progress !== "completed" && !c.archived);
  updateSprint(board, id, { state: "done", end: todayISO() });
  return next;
}
