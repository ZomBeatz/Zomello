import { useStore } from "./store";

/** Board menu > Request form…: opens Share with its Request form part in view (BoardOptions reads this once). */
let focusFor: string | null = null;
export function openRequestForm(boardId: string) {
  focusFor = boardId;
  useStore.getState().setOverlay({ shareBoardId: boardId });
}
export function takeFormFocus(boardId: string): boolean {
  if (focusFor !== boardId) return false;
  focusFor = null;
  return true;
}
