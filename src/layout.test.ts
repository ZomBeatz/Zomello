import { describe, expect, it, vi } from "vitest";
import { footMenuOn, sideShown, toggled, topHidden } from "./layout";

// Only the plain rules are tested here; the hooks need a page.
vi.mock("./store", () => ({ useStore: () => undefined }));

describe("side menu and top bar choices", () => {
  it("puts Archive, Settings and Help in one menu on phones and short screens unless set otherwise", () => {
    expect(footMenuOn(undefined, true)).toBe(true);
    expect(footMenuOn(undefined, false)).toBe(false);
    expect(footMenuOn("on", false)).toBe(true);
    expect(footMenuOn("off", true)).toBe(false);
  });

  it("shows every side menu row until one is turned off", () => {
    expect(sideShown({}, "places")).toBe(true);
    expect(sideShown({ sideHidden: ["places", "myday"] }, "myday")).toBe(false);
    expect(sideShown({ sideHidden: ["places"] }, "home")).toBe(true);
  });

  it("hides the top bar's Quick add with the side menu's until the top bar has its own choice", () => {
    expect(topHidden({})).toEqual([]);
    expect(topHidden({ sideHidden: ["quickadd"] })).toEqual(["quickadd"]);
    expect(topHidden({ sideHidden: ["quickadd"], topHidden: [] })).toEqual([]);
    expect(topHidden({ topHidden: ["search"] })).toEqual(["search"]);
  });

  it("turns one entry of a hidden list on or off", () => {
    expect(toggled(undefined, "search", false)).toEqual(["search"]);
    expect(toggled(["search"], "search", false)).toEqual(["search"]);
    expect(toggled(["search", "inbox"], "search", true)).toEqual(["inbox"]);
    expect(toggled(undefined, "search", true)).toEqual([]);
  });
});
