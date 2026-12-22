import { beforeAll, describe, expect, it } from "vitest";

// serverUpdate.ts reads the store, which loads browser pieces; give it the few it touches.
Object.assign(globalThis, {
  window: Object.assign(globalThis, { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) }),
  document: { addEventListener() {}, visibilityState: "visible", querySelector: () => null },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  location: { hash: "", search: "", href: "http://localhost/" },
});

let U: typeof import("./serverUpdate");
let S: typeof import("./social");
beforeAll(async () => {
  U = await import("./serverUpdate");
  S = await import("./social");
});

const page = (o: { open?: boolean; texts?: string[]; active?: object } = {}) =>
  ({
    querySelector: () => (o.open ? {} : null),
    querySelectorAll: () => (o.texts ?? []).map((value) => ({ value })),
    activeElement: o.active ?? null,
  }) as never;

describe("a server's update", () => {
  it("is another build than the page's; older servers don't say", () => {
    expect(U.isOtherBuild("a", "b")).toBe(true);
    expect(U.isOtherBuild("a", "a")).toBe(false);
    expect(U.isOtherBuild("a", undefined)).toBe(false);
    expect(U.isOtherBuild(undefined, "b")).toBe(false);
  });

  it("counts refreshes per build, so it stops after a few", () => {
    expect(U.triesFor(null, "b")).toBe(0);
    expect(U.triesFor("b 2", "b")).toBe(2);
    expect(U.triesFor("a 3", "b")).toBe(0);
  });

  it("waits while something would be lost", () => {
    expect(U.midEdit(page())).toBe(false);
    expect(U.midEdit(page({ open: true }))).toBe(true);
    expect(U.midEdit(page({ texts: ["", " "] }))).toBe(false);
    expect(U.midEdit(page({ texts: ["New card"] }))).toBe(true);
    expect(U.midEdit(page({ active: { tagName: "INPUT", type: "text", value: "Half a title" } }))).toBe(true);
    expect(U.midEdit(page({ active: { tagName: "INPUT", type: "text", value: "" } }))).toBe(false);
    expect(U.midEdit(page({ active: { tagName: "INPUT", type: "checkbox", value: "on" } }))).toBe(false);
  });

  it("waits for a chat message that isn't sent yet, also with the chat closed", () => {
    S.chatDrafts.set("b", { text: "On my w", picks: new Map() });
    expect(U.midEdit(page())).toBe(true);
    S.chatDrafts.set("b", { text: "", picks: new Map() });
    expect(U.midEdit(page())).toBe(false);
  });
});
