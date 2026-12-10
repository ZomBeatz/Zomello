import { beforeAll, describe, expect, it, vi } from "vitest";

// The desktop app: Tauri's bridge is there, and it isn't a phone.
Object.assign(globalThis, {
  window: Object.assign(globalThis, { __TAURI_INTERNALS__: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) }),
  document: { addEventListener() {}, visibilityState: "visible", querySelector: () => null, documentElement: {} },

  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  location: { hash: "", search: "", href: "http://localhost/" },
});

// The notification plugin: keeps what was shown and the click listener, like the real one on Windows, macOS and Linux.
const shown: { id?: number; title: string }[] = [];
let listener: ((e: { actionId: string; notification: { id: number } | null }) => void) | null = null;
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: async () => true,
  requestPermission: async () => "granted",
  sendNotification: (o: { id?: number; title: string }) => void shown.push(o),
  onAction: async (cb: typeof listener) => {
    listener = cb;
    return { unregister() {} };
  },
}));
const front: string[] = [];
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ show: async () => void front.push("show"), unminimize: async () => void front.push("unminimize"), setFocus: async () => void front.push("focus") }),
}));

let S: typeof import("./storage");
beforeAll(async () => {
  S = await import("./storage");
});

const click = async (id: number | undefined) => {
  listener!({ actionId: "tap", notification: id === undefined ? null : { id } });
  await new Promise((r) => setTimeout(r, 0));
};

describe("clicking a desktop notification", () => {
  it("brings the window to the front and opens what it's about", async () => {
    expect(S.isDesktopApp).toBe(true);
    const opened: string[] = [];
    await S.notify("Water the plants", "Home", () => opened.push("card"));
    await S.notify("Zomello: your day", "1 late.", () => opened.push("my tasks"));
    expect(listener).not.toBeNull();
    const [a, b] = shown;
    expect(a.id).toBeTypeOf("number");
    expect(a.id).not.toBe(b.id);

    await click(b.id);
    expect(opened).toEqual(["my tasks"]);
    expect(front).toEqual(["show", "unminimize", "focus"]);

    await click(a.id);
    expect(opened).toEqual(["my tasks", "card"]);
  });

  it("ignores another window's notifications and clicks it already handled", async () => {
    const opened: string[] = [];
    await S.notify("Time's up", "Focus: 25 minutes done.", () => opened.push("focus"));
    const { id } = shown.at(-1)!;
    front.length = 0;
    await click(12345); // shown by another window
    await click(undefined);
    expect(opened).toEqual([]);
    expect(front).toEqual([]);
    await click(id);
    await click(id);
    expect(opened).toEqual(["focus"]);
  });

  it("still comes to the front for notifications without anything to open", async () => {
    await S.notify("Zomello", "Notifications are working.");
    front.length = 0;
    await click(shown.at(-1)!.id);
    expect(front).toEqual(["show", "unminimize", "focus"]);
  });
});
