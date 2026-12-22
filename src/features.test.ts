import { beforeAll, describe, expect, it } from "vitest";
import type { Card } from "./types";

// features.ts reads the store, which loads browser pieces; give it the few it touches.
Object.assign(globalThis, {
  window: Object.assign(globalThis, { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) }),
  document: { addEventListener() {}, visibilityState: "visible", querySelector: () => null },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  location: { hash: "", search: "", href: "http://localhost/" },
});

let F: typeof import("./features");
beforeAll(async () => {
  F = await import("./features");
});

const card = (extra: Partial<Card> = {}) =>
  ({ startDate: null, recurrence: null, links: [], time: [], estimate: null, fields: {}, cover: null, ...extra }) as unknown as Card;

describe("feature groups", () => {
  it("keeps everything on for people who never chose", () => {
    // Sprints are the exception: off until someone turns them on.
    for (const f of F.FEATURES) expect(F.featureOn({}, f.id)).toBe(f.id !== "sprints");
    expect(F.currentPreset({})).toBe("everything");
  });

  it("recognises each preset, and a mix as none of them", () => {
    for (const p of ["simple", "standard", "everything"] as const) expect(F.currentPreset({ features: F.presetFeatures(p) })).toBe(p);
    expect(F.currentPreset({ features: { ...F.presetFeatures("simple"), time: true } })).toBeNull();
  });

  it("Simple turns every group off, but keeps the chat of shared boards", () => {
    const s = { features: F.presetFeatures("simple") };
    for (const f of F.FEATURES) expect(F.featureOn(s, f.id)).toBe(f.id === "chat");
  });

  it("always offers Board and Calendar, and the other views only with More views", () => {
    const simple = { features: F.presetFeatures("simple") };
    expect(F.viewShown(simple, "board")).toBe(true);
    expect(F.viewShown(simple, "calendar")).toBe(true);
    expect(F.viewShown(simple, "charts")).toBe(false);
    expect(F.viewShown({}, "charts")).toBe(true);
  });

  it("hides card parts of groups that are off, unless the card already uses them", () => {
    const simple = { features: F.presetFeatures("simple") };
    expect(F.sectionShown(simple, card(), "time")).toBe(false);
    // Tracked time is only information: it hides with Time tracking off, even on a card that has some.
    expect(F.sectionShown(simple, card({ estimate: 30 }), "time")).toBe(false);
    expect(F.sectionShown({ features: { time: true } }, card({ estimate: 30 }), "time")).toBe(true);
    expect(F.sectionShown(simple, card(), "startDate")).toBe(false);
    expect(F.sectionShown(simple, card({ startDate: "2026-11-02" }), "startDate")).toBe(true);
    expect(F.sectionShown(simple, card({ fields: { f1: "" } }), "fields")).toBe(false);
    expect(F.sectionShown(simple, card({ fields: { f1: 3 } }), "fields")).toBe(true);
    // Parts that belong to no group are always there.
    expect(F.sectionShown(simple, card(), "checklist")).toBe(true);
    expect(F.sectionShown(simple, card(), "dueDate")).toBe(true);
    expect(F.sectionShown(simple, card(), "reminder")).toBe(true);
  });

  it("lists card parts in Customize only for groups that are on, or parts hidden on the board", () => {
    const simple = { features: F.presetFeatures("simple") };
    expect(F.sectionOffered(simple, [], "time")).toBe(false);
    expect(F.sectionOffered(simple, [], "repeat")).toBe(false);
    expect(F.sectionOffered(simple, [], "checklist")).toBe(true);
    // Hidden with the eye while its group was off: still listed, so it can be ticked again.
    expect(F.sectionOffered(simple, ["repeat"], "repeat")).toBe(true);
    expect(F.sectionOffered({}, [], "time")).toBe(true);
  });

  it("sorts every group under a heading in Settings", () => {
    for (const f of F.FEATURES) expect(F.FEATURE_GROUPS.some((g) => g.id === f.group)).toBe(true);
  });

  it("finds features from Search by name or another word for them, on or off", () => {
    expect(F.findFeatures("sprint").map((f) => f.id)).toEqual(["sprints"]);
    expect(F.findFeatures("Recurring").map((f) => f.id)).toEqual(["planning"]);
    expect(F.findFeatures("gantt").map((f) => f.id)).toEqual(["views"]);
    expect(F.findFeatures("ti")).toEqual([]);
  });

  it("tells people about features a preset left off, but not about ones they switched off themselves", async () => {
    const { tipsFor } = await import("./tips");
    const off = (features: object) => tipsFor({ features } as never).map((t) => t.id).filter((id) => id.startsWith("off-"));
    expect(off(F.presetFeatures("simple"))).toContain("off-time");
    expect(off(F.presetFeatures("simple"))).not.toContain("off-ai");
    expect(off(F.presetFeatures("simple"))).not.toContain("off-chat");
    expect(off({ ...F.presetFeatures("everything"), time: false })).toEqual([]);
  });
});
