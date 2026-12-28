import { describe, expect, it } from "vitest";
import { topAway, type Scrolled } from "./topAwayRule";

/** Scrolls through these places and says what happened to the rows on the way. */
const go = (tops: number[], full = 3000, rows = 100, view = 500) => {
  let at: Scrolled | undefined;
  return tops.map((top) => {
    const r = topAway(at, { top, view, full }, rows);
    at = r.next;
    return r.act;
  });
};

describe("the rows at the top on the iPhone Duo", () => {
  it("go once you've scrolled down a bit, and come back on the way up", () => {
    expect(go([10, 20, 29])).toEqual([null, null, null]);
    expect(go([20, 40]).at(-1)).toBe("hide");
    expect(go([20, 400, 390, 360]).slice(-2)).toEqual([null, "show"]);
    expect(go([400, 2]).at(-1)).toBe("show");
  });
  it("stay when there's hardly anything to scroll", () => {
    expect(go([20, 60, 100], 650)).toEqual([null, null, null]);
  });
  it("stay away when iOS bounces back at the end", () => {
    expect(go([2400, 2500, 2560, 2530, 2500]).slice(-2)).toEqual([null, null]);
  });
});
