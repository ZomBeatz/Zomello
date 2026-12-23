import { useEffect, useState } from "react";

/**
 * The iPhone Duo's screens. Its clock, battery and signal don't sit in a bar across the top like on other iPhones,
 * so keeping clear of a whole bar wastes a lot of the screen. <html> gets `data-duo`, and styles.css ("iPhone Duo")
 * uses the room around them:
 *  - "cover": the outside screen. The camera and clock take a column on the right, and iOS keeps it clear.
 *  - "cover-turned": the outside screen held sideways. The camera is in a corner on the left or right; iOS keeps
 *    both sides clear, Zomello only the camera's.
 *  - "upright": unfolded, taller than wide. The clock is in the top right corner; the top bar moves up beside it.
 *  - "sideways": unfolded, wider than tall. The clock is a short column in the top right corner. Zomello keeps that
 *    column clear instead of a bar across the top. (Built with Xcode 27.2, iOS asks for that column itself; built with
 *    older ones it asks for the bar.)
 * Told by the shape of the screen and the room iOS asks to keep clear. Every other device: nothing changes.
 */
export type DuoScreen = "cover" | "cover-turned" | "upright" | "sideways";

/** The clock's column when sideways, as wide as on the outside screen. */
const COLUMN = 84;

/** Outside screen held sideways: which side the camera is on. */
export function cameraSide(s: { left: number; right: number; orientation?: number }): "left" | "right" {
  if (s.left >= 60 && s.right >= 60) return s.orientation === 90 ? "left" : "right";
  return s.left >= 60 ? "left" : "right";
}

/** An unfolded Duo is at least this wide and tall; no other iPhone's short side is. */
const UNFOLDED = 600;

/**
 * Told apart by the width: as a web app on the Home Screen, iOS takes a bar's height off the page for the clock, and
 * after turning the phone it often leaves it off (951 x 587 instead of 951 x 669), so the height says little.
 * `webApp`: opened from the Home Screen icon of a Zomello Server. Unfolded upright, its page starts below the clock.
 */
export function duoScreen(s: { width: number; height: number; top: number; right: number; left: number; webApp?: boolean }): DuoScreen | null {
  if (s.width > s.height) {
    const side = Math.max(s.left, s.right);
    // Other iPhones held sideways are at most 440 high, and about twice as wide as high.
    if (s.width >= 900) return s.height >= 500 && ((s.right >= 60 && s.left < 20) || s.top >= 60) ? "sideways" : null;
    return side >= 60 && s.width / s.height < 1.85 ? "cover-turned" : null;
  }
  if (s.width >= UNFOLDED) return s.top >= 60 || (s.webApp && s.width < 700) ? "upright" : null;
  return s.right >= 60 && s.left < 20 ? "cover" : null;
}

/** Opened from its icon on the Home Screen, without Safari's bars. */
const isWebApp = () => (navigator as { standalone?: boolean }).standalone === true;

const isIPhone = () => typeof navigator !== "undefined" && /iPhone/.test(navigator.userAgent);

/** Any of the Duo's screens, however it's held, by its shape alone: other iPhones are longer. */
export function duoShaped(width: number, height: number): boolean {
  return Math.max(width, height) / Math.min(width, height) < 1.7;
}

/** This is an iPhone Duo. */
export const isDuo = () => isIPhone() && duoShaped(window.innerWidth, window.innerHeight);

/** The Duo has room beside the page for the clock, battery and signal, so they don't have to hide (statusBar.ts). The
 * outside screen held sideways is the exception: iOS never shows them there, whatever an app asks (DuoClock.tsx). */
export const hasRoomForClock = () =>
  isDuo() && !(window.innerWidth > window.innerHeight && window.innerHeight < UNFOLDED);

let current: DuoScreen | null = null;
let keptClear = "";

/** Follow folding, unfolding and turning for as long as the app is open. */
export function installDuo(): () => void {
  if (!isIPhone()) return () => {};
  // As big as the room iOS asks for, so they report every change (iOS updates that a moment after the screen turns).
  // One for each side: turned from one side to the other, the room moves across but its size stays the same.
  // They read env() itself: --safe-* are changed below.
  const probe = (side: string) => {
    const el = document.createElement("div");
    el.style.cssText = `position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;height:1px;width:env(safe-area-inset-${side},0px)`;
    document.body.append(el);
    return el;
  };
  const probes = { top: probe("top"), right: probe("right"), left: probe("left") };
  const apply = () => {
    const px = (el: HTMLElement) => el.getBoundingClientRect().width;
    const room = { top: px(probes.top), right: px(probes.right), left: px(probes.left) };
    const next = duoScreen({ width: window.innerWidth, height: window.innerHeight, ...room, webApp: isWebApp() });
    // What to keep clear where that differs from what iOS asks for.
    let clear: Record<string, number> = {};
    // Sideways with a bar across the top asked for: the clock's column instead.
    if (next === "sideways" && room.right < 60) clear = { top: 0, right: COLUMN };
    const camera = next === "cover-turned" ? cameraSide({ ...room, orientation: window.orientation }) : null;
    if (camera) clear = { left: 0, right: 0, [camera]: Math.max(room.left, room.right) };
    // The page starts below the clock (a web app): nothing to move up beside it.
    const below = next === "upright" && room.top < 60;
    const key = JSON.stringify([next, clear, below]);
    if (key === keptClear) return;
    keptClear = key;
    current = next;
    const root = document.documentElement;
    if (next) root.dataset.duo = next;
    else delete root.dataset.duo;
    root.toggleAttribute("data-below-clock", below);
    if (camera) root.dataset.camera = camera;
    else delete root.dataset.camera;
    for (const side of ["top", "right", "left"]) {
      if (side in clear) root.style.setProperty(`--safe-${side}`, `${clear[side]}px`);
      else root.style.removeProperty(`--safe-${side}`);
    }
    window.dispatchEvent(new Event("zomello-duo"));
  };
  const watch = new ResizeObserver(apply);
  Object.values(probes).forEach((el) => watch.observe(el));
  window.addEventListener("resize", apply);
  // Turned from one side to the other: the size stays the same.
  window.addEventListener("orientationchange", apply);
  apply();
  return () => {
    watch.disconnect();
    window.removeEventListener("resize", apply);
    window.removeEventListener("orientationchange", apply);
    Object.values(probes).forEach((el) => el.remove());
  };
}

/** Which of the Duo's screens this is, kept up to date (null on every other device). */
export function useDuo(): DuoScreen | null {
  const [duo, setDuo] = useState(current);
  useEffect(() => {
    const h = () => setDuo(current);
    h();
    window.addEventListener("zomello-duo", h);
    return () => window.removeEventListener("zomello-duo", h);
  }, []);
  return duo;
}
