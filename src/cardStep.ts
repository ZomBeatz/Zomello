import { useStore } from "./store";
import { cardsOnScreen } from "./components/CardTile";
import type { ID } from "./types";

/**
 * The cards before and after this one, in the order the board shows them (bucket by bucket, with the board's
 * filters and sorting). Null when the card isn't on the board on screen, say when it was opened from search.
 */
export function cardNeighbors(id: ID): { prev: ID | null; next: ID | null } | null {
  const ids = cardsOnScreen();
  const i = ids.indexOf(id);
  if (i < 0) return null;
  return { prev: ids[i - 1] ?? null, next: ids[i + 1] ?? null };
}

/** Open the previous (-1) or next (1) card on the board, without closing the card window first. */
export function stepCard(dir: 1 | -1): boolean {
  const st = useStore.getState();
  if (!st.openCardId) return false;
  const n = cardNeighbors(st.openCardId);
  const to = n && (dir === 1 ? n.next : n.prev);
  if (!to) return false;
  st.openCard(to);
  return true;
}
