import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { applyPack, readPack } from "./i18n";
import italian from "./locales/it.json";
import type { AppData, Card } from "./types";

// reminders.ts reads the store, which loads browser pieces; give it the few it touches.
Object.assign(globalThis, {
  window: Object.assign(globalThis, { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) }),
  document: { addEventListener() {}, visibilityState: "visible", querySelector: () => null, documentElement: {} },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  location: { hash: "", search: "", href: "http://localhost/" },
});

let R: typeof import("./reminders");
beforeAll(async () => {
  R = await import("./reminders");
});
afterEach(() => applyPack(null));

const data = { settings: { me: "" } } as unknown as AppData;
const card = (dueDate: string) => ({ dueDate, assignees: [] }) as unknown as Card;
const day = "2026-12-10";

describe("the daily summary", () => {
  it("says what's due today and late", () => {
    expect(R.digestText(data, [card(day), card(day), card("2026-12-01")], day)).toBe("2 due today, 1 late. Open My Tasks to see them.");
    expect(R.digestText(data, [card(day)], day)).toBe("1 due today. Open My Tasks to see them.");
    expect(R.digestText(data, [card("2026-12-01")], day)).toBe("1 late. Open My Tasks to see them.");
    expect(R.digestText(data, [card("2026-12-20")], day)).toBeNull();
  });

  it("is translated whole", () => {
    applyPack(readPack(JSON.stringify(italian)).pack);
    expect(R.digestText(data, [card(day), card("2026-12-01")], day)).toBe("1 in scadenza oggi, 1 in ritardo. Apri Le mie attività per vederle.");
    expect(R.digestText(data, [card("2026-12-01")], day)).toBe("1 in ritardo. Apri Le mie attività per vederle.");
  });
});
