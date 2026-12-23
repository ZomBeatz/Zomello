import { describe, expect, it } from "vitest";
import { cameraSide, duoScreen, duoShaped } from "./duo";

const none = { top: 0, right: 0, left: 0 };

describe("the iPhone Duo's screens", () => {
  it("tells its three layouts apart", () => {
    expect(duoScreen({ width: 466, height: 678, ...none, right: 84 })).toBe("cover");
    expect(duoScreen({ width: 669, height: 951, ...none, top: 82 })).toBe("upright");
    expect(duoScreen({ width: 951, height: 669, ...none, top: 82 })).toBe("sideways");
  });
  it("knows sideways too when iOS asks for the clock's column itself", () => {
    expect(duoScreen({ width: 951, height: 669, ...none, right: 84 })).toBe("sideways");
  });
  it("knows the outside screen held sideways, and which side the camera is on", () => {
    expect(duoScreen({ width: 678, height: 466, top: 0, right: 84, left: 84 })).toBe("cover-turned");
    expect(duoScreen({ width: 678, height: 466, top: 0, right: 84, left: 0 })).toBe("cover-turned");
    expect(cameraSide({ right: 84, left: 84, orientation: -90 })).toBe("right");
    expect(cameraSide({ right: 84, left: 84, orientation: 90 })).toBe("left");
    expect(cameraSide({ right: 0, left: 84, orientation: -90 })).toBe("left");
  });
  it("keeps the clock on every Duo screen, and leaves other iPhones as they were", () => {
    for (const [w, h] of [[466, 678], [678, 466], [669, 951], [951, 669]]) expect(duoShaped(w, h)).toBe(true);
    for (const [w, h] of [[874, 402], [956, 440], [667, 375]]) expect(duoShaped(w, h)).toBe(false);
  });
  it("leaves it alone when the clock is hidden", () => {
    expect(duoScreen({ width: 951, height: 669, ...none })).toBeNull();
  });
  it("knows them as a web app from the Home Screen, where iOS takes height off the page", () => {
    // Turned back after being held upright: a bar's height is still missing (eajoya's iPhone Duo).
    expect(duoScreen({ width: 951, height: 587, ...none, right: 84, webApp: true })).toBe("sideways");
    expect(duoScreen({ width: 466, height: 596, ...none, right: 84, webApp: true })).toBe("cover");
    expect(duoScreen({ width: 678, height: 384, top: 0, right: 84, left: 84, webApp: true })).toBe("cover-turned");
    expect(duoScreen({ width: 669, height: 869, ...none, webApp: true })).toBe("upright");
  });
  it("adds nothing in a Safari tab, which keeps the page clear of the clock itself", () => {
    for (const [width, height] of [[382, 580], [594, 368], [669, 867], [951, 585], [385, 571]]) expect(duoScreen({ width, height, ...none })).toBeNull();
  });
  it("leaves other iPhones alone as web apps too", () => {
    expect(duoScreen({ width: 402, height: 812, ...none, webApp: true })).toBeNull();
    expect(duoScreen({ width: 956, height: 440, top: 0, right: 62, left: 62, webApp: true })).toBeNull();
    expect(duoScreen({ width: 693, height: 320, top: 0, right: 62, left: 62, webApp: true })).toBeNull();
  });
  it("leaves other phones and tablets alone", () => {
    expect(duoScreen({ width: 402, height: 874, ...none, top: 62 })).toBeNull();
    expect(duoScreen({ width: 874, height: 402, top: 0, right: 62, left: 62 })).toBeNull();
    expect(duoScreen({ width: 1032, height: 1376, ...none, top: 32 })).toBeNull();
  });
});
