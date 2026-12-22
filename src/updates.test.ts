import { beforeAll, describe, expect, it } from "vitest";

Object.assign(globalThis, {
  window: Object.assign(globalThis, { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) }),
  document: { addEventListener() {}, visibilityState: "visible", querySelector: () => null },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  location: { hash: "", search: "", href: "http://localhost/" },
});

let U: typeof import("./updates");
beforeAll(async () => {
  U = await import("./updates");
});

describe("update check", () => {
  it("compares versions as numbers", () => {
    expect(U.isNewer("v0.7.1", "0.7.0")).toBe(true);
    expect(U.isNewer("0.7.10", "0.7.9")).toBe(true);
    expect(U.isNewer("1.0", "0.9.9")).toBe(true);
    expect(U.isNewer("v0.7.0", "0.7.0")).toBe(false);
    expect(U.isNewer("0.6.2", "0.7.0")).toBe(false);
    expect(U.isNewer("0.8.0-beta", "0.8.0")).toBe(false);
  });

  it("isn't offered in a browser or the tests (only the desktop app and server admins)", () => {
    expect(U.canCheckUpdates()).toBe(false);
  });
});

describe("release notes summary", () => {
  const notes = `**Which file do I need?** The table in the README says which one fits your device.

**Zomello can update itself on computers.**

- **Updates from inside the app** (Windows): press Update now.
- **List and Calendar on phones:** rows and dots.
- **A shorter press-and-hold menu** on phones.
- **Easier to read:** a darker blue.
- Fixed: something small.`;

  it("takes the bold first line, not the download hint", () => {
    expect(U.summarize(notes).headline).toBe("Zomello can update itself on computers.");
  });

  it("takes the labels of the first three changes", () => {
    expect(U.summarize(notes).highlights).toEqual(["Updates from inside the app", "List and Calendar on phones", "A shorter press-and-hold menu"]);
  });

  it("copes with notes without either", () => {
    expect(U.summarize("See CHANGELOG.md.")).toEqual({ headline: undefined, highlights: [] });
  });
});
