/** When the rows at the top go and come back (topAway.ts), apart from the page so it can be tested. */

/** Scrolled this far one way before the rows go or come back. */
const FAR = 30;

export interface Scrolled {
  top: number;
  /** How far the same way since the last turn: down is above zero. */
  run: number;
}

/** What a scroll means for the rows: "hide", "show", or nothing. `rows`: how high they are together. */
export function topAway(was: Scrolled | undefined, now: { top: number; view: number; full: number }, rows: number): { next: Scrolled; act: "hide" | "show" | null } {
  const end = now.full - now.view;
  const step = now.top - (was?.top ?? 0);
  // Past the end, iOS bounces back up by itself: that's not someone scrolling up.
  if (step < 0 && now.top >= end - 1) return { next: { top: now.top, run: 0 }, act: null };
  const run = was && Math.sign(step) === Math.sign(was.run) ? was.run + step : step;
  const next = { top: now.top, run };
  if (now.top <= 4 || run < -FAR) return { next, act: "show" };
  // Without the rows there's more room to show things in. With little left to scroll, that would jump about.
  if (run > FAR && end > rows + 80) return { next, act: "hide" };
  return { next, act: null };
}
