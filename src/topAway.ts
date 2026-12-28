import { useStore } from "./store";
import { topAway, type Scrolled } from "./topAwayRule";

/**
 * iPhone Duo: the rows at the top slide away while scrolling down and come back on the way up (its buttons are in the
 * bar beside or below the page, so nothing goes missing). Every other device: they stay.
 */

/** The top bar, and a board's own rows. */
const ROWS = ".phone-bar, .board-page > :is(.board-header, .toolbar, .sprint-bar)";
export function installTopAway(): () => void {
  const root = document.documentElement;
  let seen = new WeakMap<Element, Scrolled>();
  let away: HTMLElement[] = [];
  let quietUntil = 0;
  const show = () => {
    for (const el of away) {
      el.style.marginTop = "";
      delete el.dataset.away;
    }
    if (away.length) quietUntil = Date.now() + 300;
    away = [];
  };
  // Unfolded upright in the app, the top bar is beside the clock: without it, the page would be under the clock.
  const rows = () =>
    [...document.querySelectorAll<HTMLElement>(ROWS)].filter(
      (el) => el.offsetHeight && !(el.matches(".phone-bar") && root.dataset.duo === "upright" && !root.hasAttribute("data-below-clock")),
    );
  const onScroll = (e: Event) => {
    const el = e.target;
    if (!root.dataset.duo || !(el instanceof HTMLElement) || !el.closest(".main")) return;
    const now = { top: el.scrollTop, view: el.clientHeight, full: el.scrollHeight };
    // Making room moves things by itself; and nothing moves under a card being dragged, or while typing a filter.
    const busy = Date.now() < quietUntil || document.body.classList.contains("dragging-card") || useStore.getState().selecting || (document.activeElement?.matches("input, select") && !!document.activeElement.closest(ROWS));
    if (busy) return void seen.set(el, { top: now.top, run: 0 });
    const list = away.length ? away : rows();
    // Swiping sideways to another bucket counts as being at the top: an empty one has nothing to scroll to get them back.
    const { next, act } = topAway(seen.get(el), now, away.length ? 0 : list.reduce((n, r) => n + r.offsetHeight, 0));
    seen.set(el, next);
    if (act === "show") show();
    else if (act === "hide" && !away.length) {
      quietUntil = Date.now() + 300;
      away = list;
      const heights = list.map((r) => r.offsetHeight);
      list.forEach((r, i) => {
        r.style.marginTop = `-${heights[i]}px`;
        r.dataset.away = "";
      });
    }
  };
  const reset = () => {
    show();
    seen = new WeakMap();
  };
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("zomello-duo", reset);
  // Somewhere else, another view, or picking cards (which has its own row up there).
  const unsub = useStore.subscribe((s, was) => {
    if (s.route !== was.route || s.data.ui !== was.data.ui || s.selecting !== was.selecting) reset();
  });
  return () => {
    show();
    document.removeEventListener("scroll", onScroll, { capture: true });
    window.removeEventListener("zomello-duo", reset);
    unsub();
  };
}
