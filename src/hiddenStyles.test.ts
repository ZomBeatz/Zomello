import { beforeAll, describe, expect, it } from "vitest";
import type { Card } from "./types";

Object.assign(globalThis, {
  window: Object.assign(globalThis, { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) }),
  document: { addEventListener() {}, visibilityState: "visible", querySelector: () => null, documentElement: { hasAttribute: () => false } },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  location: { hash: "", search: "", href: "http://localhost/" },
});

let H: typeof import("./hiddenStyles");
let useStore: typeof import("./store").useStore;
beforeAll(async () => {
  H = await import("./hiddenStyles");
  ({ useStore } = await import("./store"));
});

type Msg = import("./social").Message;
let n = 0;
const msg = (userId: string, text: string, fire: string[] = []): Msg => ({
  id: ++n, boardId: "b", userId, author: userId, text, files: [], replyTo: null, createdAt: Date.now(), edited: false,
  reactions: fire.length ? [{ emoji: "🔥", users: fire }] : [],
});

describe("finding the hidden styles", () => {
  it("Walkie-Talkie: someone else answers over with over and out", () => {
    const a = msg("sam", "Snacks are secured, over");
    expect(H.chatEggs("b", [a, msg("alex", "Over and out!")], [a])).toBe("walkie");
    expect(H.chatEggs("b", [a, msg("sam", "over and out")], [a])).toBeNull();
    const b = msg("sam", "game over");
    expect(H.chatEggs("b", [b, msg("alex", "over and out please")], [b])).toBeNull();
  });

  it("Dial-Up: brb, g2g and ttyl in one chat, set off by the newest message", () => {
    const old = [msg("sam", "brb"), msg("alex", "ok g2g")];
    expect(H.chatEggs("b", [...old, msg("pat", "ttyl")], old)).toBe("dialup");
    expect(H.chatEggs("b", [...old, msg("pat", "see you")], old)).toBeNull();
    expect(H.chatEggs("b", [msg("sam", "brbr g2go")], [])).toBeNull();
  });

  it("Campfire: every person on the board, not just some", () => {
    useStore.setState((s) => ({ data: { ...s.data, boards: { ...s.data.boards, b: { id: "b", ownerId: "pat", members: [{ userId: "sam" }, { userId: "alex" }] } as never } } }));
    const m = msg("sam", "fire?", ["sam", "alex"]);
    expect(H.chatEggs("b", [m], [])).toBeNull();
    const all = { ...m, reactions: [{ emoji: "🔥", users: ["sam", "alex", "pat"] }] };
    expect(H.chatEggs("b", [all], [m])).toBe("campfire");
    expect(H.chatEggs("b", [all], [all])).toBeNull();
  });

  it("Nice List: a Santa card's checklist, checked twice", () => {
    const card = (title: string, ticks: boolean[]) => ({ id: "c", title, checklist: ticks.map((done, i) => ({ id: `${i}`, text: "", done })) }) as unknown as Card;
    let step = 0;
    for (const t of [[true, false], [true, true], [true, false], [false, false], [true, false], [true, true]]) step = H.niceListStep(card("Santa's list", t), step);
    expect(step).toBe(3);
    step = 0;
    for (const t of [[true, true], [true, false], [true, true]]) step = H.niceListStep(card("Santa's list", t), step);
    expect(step).toBe(1);
    expect(H.niceListStep(card("Shopping", [true]), 2)).toBe(0);
  });
});
