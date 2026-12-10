import { beforeAll, describe, expect, it } from "vitest";
import type { NotifySettings } from "./types";

// notifications.ts reads the store, which loads browser pieces; give it the few it touches (as features.test.ts does).
Object.assign(globalThis, {
  window: Object.assign(globalThis, { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) }),
  document: { addEventListener() {}, visibilityState: "visible", querySelector: () => null },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  location: { hash: "", search: "", href: "http://localhost/" },
});

let N: typeof import("./notifications");
beforeAll(async () => {
  N = await import("./notifications");
});

const s = (notify?: NotifySettings) => ({ notify });
const at = (hh: number, mm = 0) => new Date(2026, 11, 9, hh, mm);

describe("notification choices", () => {
  it("starts at What's for you: things for you pop, the rest waits in the inbox", () => {
    expect(N.howNotified(s(), "assigned")).toBe("pop");
    expect(N.howNotified(s(), "chatMention")).toBe("pop");
    expect(N.howNotified(s(), "changes")).toBe("quiet");
    expect(N.howNotified(s(), "chat")).toBe("quiet");
    expect(N.howNotified(s({ level: "all" }), "chat")).toBe("pop");
    expect(N.howNotified(s({ level: "reminders" }), "mention")).toBe("quiet");
    expect(N.howNotified(s({ level: "reminders" }), "reminder")).toBe("pop");
  });

  it("uses the Advanced choices only in Advanced, and keeps them for later", () => {
    const kinds = { assigned: "off", changes: "pop" } as const;
    expect(N.howNotified(s({ mode: "advanced", kinds }), "assigned")).toBe("off");
    expect(N.howNotified(s({ mode: "advanced", kinds }), "changes")).toBe("pop");
    // Kinds without a choice follow the Basic level.
    expect(N.howNotified(s({ mode: "advanced", level: "reminders", kinds }), "mention")).toBe("quiet");
    expect(N.howNotified(s({ mode: "basic", kinds }), "assigned")).toBe("pop");
  });

  it("gives each chat its own choice, or one from the kinds", () => {
    expect(N.chatNotify(s(), "b")).toBe("mentions");
    expect(N.chatNotify(s({ level: "all" }), "b")).toBe("all");
    expect(N.chatNotify(s({ level: "reminders" }), "b")).toBe("none");
    expect(N.chatNotify(s({ level: "reminders", chats: { b: "all" } }), "b")).toBe("all");
    expect(N.chatNotify(s({ level: "reminders", chats: { b: "all" } }), "other")).toBe("none");
    expect(N.chatNotify(s({ mode: "advanced", kinds: { chatMention: "off" } }), "b")).toBe("none");
  });

  it("keeps quiet hours, over midnight too, only in Advanced", () => {
    const night = s({ mode: "advanced", quiet: { on: true, from: "22:00", to: "07:00" } });
    expect(N.inQuietHours(night, at(23, 30))).toBe(true);
    expect(N.inQuietHours(night, at(6, 59))).toBe(true);
    expect(N.inQuietHours(night, at(7))).toBe(false);
    expect(N.inQuietHours(night, at(12))).toBe(false);
    const lunch = s({ mode: "advanced", quiet: { on: true, from: "12:00", to: "13:00" } });
    expect(N.inQuietHours(lunch, at(12, 30))).toBe(true);
    expect(N.inQuietHours(lunch, at(13))).toBe(false);
    expect(N.inQuietHours(s({ mode: "advanced", quiet: { on: true, from: "09:00", to: "09:00" } }), at(9))).toBe(false);
    expect(N.inQuietHours(s({ mode: "advanced", quiet: { on: false, from: "00:00", to: "23:59" } }), at(12))).toBe(false);
    expect(N.inQuietHours(s({ mode: "basic", quiet: { on: true, from: "00:00", to: "23:59" } }), at(12))).toBe(false);
  });

  it("groups inbox kinds like the server does", () => {
    expect(["done", "moved", "due"].map(N.inboxKind)).toEqual(["changes", "changes", "changes"]);
    expect(["chat-mention", "chat-reply"].map(N.inboxKind)).toEqual(["chatMention", "chatMention"]);
    expect(["invite", "team", "teamBoard"].map(N.inboxKind)).toEqual(["people", "people", "people"]);
    expect(N.inboxKind("report")).toBeNull();
  });

  it("tells the same thing once a minute", () => {
    expect(N.firstTime("x", 1_000)).toBe(true);
    expect(N.firstTime("x", 30_000)).toBe(false);
    expect(N.firstTime("x", 70_000)).toBe(true);
  });
});
