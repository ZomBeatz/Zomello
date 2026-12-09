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
