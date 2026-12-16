import { addDays } from "date-fns";
import { archiveCard } from "./actions";
import { useStore } from "./store";
import { cardsOnScreen, hoveredCardId } from "./components/CardTile";
import { stepCard } from "./cardStep";
import { copyPicked } from "./cardClipboard";
import { featureOn, viewShown } from "./features";
import { toISO } from "./utils";
import type { ViewMode } from "./types";
import { toggleDone } from "./blocked";
import { tr } from "./i18n";

export const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  {
    group: tr("Anywhere"),
    items: [
      [tr("Ctrl K"), tr("Search everything")],
      [tr("N  or  Ctrl N"), tr("Quick-add a task")],
      [tr("Ctrl Z"), tr("Undo")],
      [tr("Ctrl Shift Z  or  Ctrl Y"), tr("Redo")],
      ["H", "Home"],
      ["M", tr("My Tasks")],
      ["D", tr("My Day")],
      ["[", tr("Collapse / expand the sidebar")],
      [tr("Ctrl Scroll"), tr("Zoom in / out")],
      [tr("Ctrl +  or  Ctrl −"), tr("Zoom in / out")],
      [tr("Ctrl 0"), tr("Reset zoom")],
      ["?", tr("Help and these shortcuts")],
      [tr("Esc"), tr("Close dialogs and menus")],
    ],
  },
  {
    group: tr("On a board"),
    items: [
      [tr("1 to 5"), tr("Board / List / Calendar / Timeline / Charts")],
      ["/", tr("Filter cards")],
      ["B", tr("Customize the board")],
    ],
  },
  {
    group: tr("Hovering a card"),
    items: [
      [tr("Enter  or  E"), tr("Open it")],
      ["C", tr("Complete / un-complete")],
      ["T", tr("Start / pause its timer")],
      ["F", tr("Start a focus countdown on it")],
      ["D", tr("Due today (again: tomorrow)")],
      ["A", tr("Archive")],
      [tr("Shift D"), tr("Duplicate")],
      [tr("Right-click"), tr("All card actions")],
      [tr("Ctrl click"), tr("Select cards (then move, copy or ask AI about them)")],
      [tr("Ctrl C  or  Ctrl X"), tr("Copy or cut the selected cards (or the one you point at)")],
      [tr("Ctrl V"), tr("Paste them into the bucket you point at, on any board")],
      [tr("Shift Space"), tr("Pick up a focused card / bucket, then arrows to move, Space to drop, Esc to cancel")],
    ],
  },
  {
    group: tr("In a card"),
    items: [
      [tr("J  or  K"), tr("Next or previous card on the board")],
      [tr("Alt ←"), tr("Back to the card you came from")],
      [tr("Ctrl Enter"), tr("Add the note you typed")],
      [tr("Esc"), tr("Close")],
    ],
  },
];

const VIEWS: ViewMode[] = ["board", "list", "calendar", "timeline", "charts"];

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && !!t.closest("input, textarea, select, [contenteditable]");

export function handleShortcut(e: KeyboardEvent) {
  const st = useStore.getState();
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  if (ctrl && key === "k") {
    e.preventDefault();
    st.setOverlay({ searchOpen: !st.searchOpen });
    return;
  }
  if (ctrl && key === "n") {
    e.preventDefault();
    st.setOverlay({ quickAddOpen: true });
    return;
  }
  // Inside text fields, leave Ctrl+Z etc. to the browser's own text undo.
  if (isTyping(e.target)) return;

  // Back out of a card we reached through a link.
  if (e.altKey && e.key === "ArrowLeft" && st.openCardId && st.cardTrail.length) {
    e.preventDefault();
    return st.cardBack();
  }

  if (ctrl && (key === "z" || key === "y")) {
    e.preventDefault();
    const redo = key === "y" || e.shiftKey;
    const ok = redo ? st.redo() : st.undo();
    if (ok) st.toast(redo ? tr("Redone") : tr("Undone"));
    return;
  }
  const modalOpen = !!document.querySelector(".modal-backdrop, .ctx-menu, .popover");
  // Select every card on screen, to change them all at once.
  if (ctrl && key === "a" && st.route.page === "board" && !modalOpen) {
    e.preventDefault();
    return st.selectCards(cardsOnScreen());
  }
  // Copy or cut the selected cards (or the one under the mouse), unless some text is selected.
  if (ctrl && (key === "c" || key === "x") && !e.shiftKey && !modalOpen && !window.getSelection()?.toString()) {
    const over = hoveredCardId && document.querySelector(".card-tile:hover") ? hoveredCardId : null;
    if (copyPicked(over, key === "x")) e.preventDefault();
    return;
  }
  if (ctrl || e.altKey) return;
  // With a card open (and no menu over it), J and K go to the next and previous card on the board.
  if ((key === "j" || key === "k") && st.openCardId && !document.querySelector(".ctx-menu, .popover") && [...document.querySelectorAll(".modal-backdrop")].pop()?.querySelector(".card-modal")) {
    if (stepCard(key === "j" ? 1 : -1)) e.preventDefault();
    return;
  }
  if (modalOpen) return;

  if (e.key === "Escape" && st.selected.length) return st.clearSelected();

  // Hover actions on a card.
  const card = hoveredCardId ? st.data.cards[hoveredCardId] : undefined;
  if (card && document.querySelector(".card-tile:hover")) {
    switch (e.key) {
      case "Enter":
      case "e":
        e.preventDefault();
        return st.openCard(card.id);
      case "c":
        return void toggleDone(card);
      case "t":
        if (card.time.some((t) => t.end === null)) return st.stopTimer();
        return featureOn(st.data.settings, "time") ? st.startTimer(card.id) : undefined;
      case "f":
        return featureOn(st.data.settings, "time") ? st.startFocus(st.data.settings.focusMinutes, card.id) : undefined;
      case "d": {
        const today = toISO(new Date());
        return st.updateCard(card.id, { dueDate: card.dueDate === today ? toISO(addDays(new Date(), 1)) : today });
      }
      case "a":
        return archiveCard(card);
      case "D":
        st.duplicateCard(card.id);
        return st.toast(tr("Duplicated card"), { undo: true });
    }
  }

  if (e.key === "/" && e.shiftKey) return st.setOverlay({ helpOpen: true });

  switch (e.key) {
    case "n":
      e.preventDefault();
      return st.setOverlay({ quickAddOpen: true });
    case "?":
      return st.setOverlay({ helpOpen: true });
    case "h":
      return st.navigate({ page: "home" });
    case "m":
      return st.navigate({ page: "mytasks" });
    case "d":
      return st.navigate({ page: "myday" });
    case "[":
      return st.updateSettings({ sidebarCollapsed: !st.data.settings.sidebarCollapsed });
  }

  if (st.route.page === "board") {
    const boardId = st.route.boardId;
    if (e.key >= "1" && e.key <= "5") {
      const view = VIEWS[+e.key - 1];
      return viewShown(st.data.settings, view) ? st.setBoardUi(boardId, { view }) : undefined;
    }
    if (e.key === "/") {
      e.preventDefault();
      return document.querySelector<HTMLInputElement>(".search-box input")?.focus();
    }
    if (e.key === "b") return st.setOverlay({ customizeBoardId: boardId });
  }
}
