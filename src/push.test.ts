import { beforeAll, describe, expect, it } from "vitest";

// push.ts reads the store's neighbours, which load browser pieces; give it the few it touches.
Object.assign(globalThis, {
  window: Object.assign(globalThis, { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) }),
  document: { addEventListener() {}, visibilityState: "visible", querySelector: () => null },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  location: { hash: "", search: "", href: "http://localhost/" },
});

let P: typeof import("./push");
beforeAll(async () => {
  P = await import("./push");
});

describe("notifications while Zomello is closed", () => {
  it("words every kind of inbox item, a chat message and a test, with the server's placeholders", () => {
    const lines = P.pushLines();
    // The kinds the server puts in the inbox (social.rs, and inboxLine in social.ts).
    for (const kind of ["assigned", "mention", "comment", "done", "moved", "due", "chat-mention", "chat-reply", "request", "report", "invite", "team", "teamBoard", "chat", "test", "news"]) {
      expect(lines[kind], kind).toBeTruthy();
    }
    expect(lines.assigned).toContain("{from}");
    expect(lines.assigned).toContain("{card}");
    expect(lines.chat).toContain("{author}");
    expect(lines.teamBoard).toContain("{team}");
  });

  it("isn't offered away from a server", () => {
    expect(P.pushWay()).toBeNull();
    expect(P.pushActive()).toBe(false);
  });
});
