import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ID } from "./types";

Object.assign(globalThis, {
  window: Object.assign(globalThis, { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) }),
  document: { addEventListener() {}, visibilityState: "visible", querySelector: () => null },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  location: { hash: "", search: "", href: "http://localhost/" },
});

let R: typeof import("./refs");
let S: typeof import("./sprints");
let U: typeof import("./utils");
let useStore: typeof import("./store").useStore;
beforeAll(async () => {
  R = await import("./refs");
  S = await import("./sprints");
  U = await import("./utils");
  ({ useStore } = await import("./store"));
});

let board: ID;
let list: ID;
let card: ID;
const st = () => useStore.getState();
beforeEach(() => {
  board = st().createBoard("Home");
  list = st().createList(board, "To do");
  card = st().createCard(list, "Buy [red] paint");
});

describe("names in comments and chat", () => {
  it("fills in names from what this person can see", () => {
    expect(R.refText(`see #[card:${card}] on #[board:${board}], @[name:Sam]`)).toBe("see #Buy [red] paint on #Home, @Sam");
    expect(R.refText("#[card:secret] @[user:gone]")).toBe("#Private card @someone");
    expect(R.refCards(`#[card:a] #[card:a] #[card:b]`)).toEqual(["a", "b"]);
  });

  it("sends picks as references, and shows them as names again when editing", () => {
    const picks: import("./refs").Picks = new Map();
    const a = R.addPick(picks, "#Paint", "#[card:a]");
    const b = R.addPick(picks, "#Paint", "#[card:b]");
    expect([a, b]).toEqual(["#Paint", "#Paint (2)"]);
    expect(R.encodeRefs(`${b} then ${a}`, picks)).toBe("#[card:b] then #[card:a]");
    // Whole names only: a longer name that starts the same stays as typed.
    const people: import("./refs").Picks = new Map([["@Sam", "@[user:s]"]]);
    expect(R.encodeRefs("@Sam, @Samuel and pat@Sam (@Sam)", people)).toBe("@[user:s], @Samuel and pat@Sam (@[user:s])");
    expect(R.pickedRanges("hi @Sam!", people)).toEqual([{ start: 3, end: 7, label: "@Sam" }]);
    const back: import("./refs").Picks = new Map();
    const text = `do #[card:${card}] now`;
    expect(R.encodeRefs(R.decodeRefs(text, back), back)).toBe(text);
  });

  it("can't be used to smuggle in a link", () => {
    st().updateCard(card, { title: "x](https://evil.example)" });
    expect(R.refMarkdown(`#[card:${card}]`)).toBe(`[\\#x\\]\\(https://evil\\.example\\)](#zref-card-${card})`);
  });
});

describe("sprints", () => {
  it("moves unfinished cards on, and keeps finished ones", () => {
    const b = () => st().data.boards[board];
    const one = S.addSprint(b());
    const two = S.addSprint(b());
    S.updateSprint(b(), one, { state: "active" });
    const done = st().createCard(list, "Done");
    st().updateCard(card, { sprintId: one });
    st().updateCard(done, { sprintId: one, progress: "completed" });
    expect(U.matchesFilter(st().data.cards[card], { ...U.emptyFilter(), sprint: one })).toBe(true);
    expect(U.matchesFilter(st().data.cards[card], { ...U.emptyFilter(), sprint: "none" })).toBe(false);
    S.finishSprint(b(), one);
    expect(st().data.cards[card].sprintId).toBe(two);
    expect(st().data.cards[done].sprintId).toBe(one);
    S.deleteSprint(b(), two);
    expect(st().data.cards[card].sprintId).toBeNull();
    expect(b().sprints!.map((s) => s.state)).toEqual(["done"]);
  });
});
