import type { Settings } from "./types";
import { isApplePhoneOrTablet, isMobileApp, waitForAppBridge } from "./storage";
import { inZomelloApp } from "./places";
import { isUnfoldedIPhone } from "./duo";

/**
 * The phone app: show or hide the phone's status bar (Settings > Appearance > Status bar). Zomello keeps room
 * for it at the top, and on some phones, like the iPhone Duo, it is tall and mostly empty, which costs a lot of
 * the screen when the phone is held sideways. Hidden, a swipe down from the top shows it for a moment.
 * Android: MainActivity.setStatusBar. iPhone and iPad: the set_status_bar command (ZomelloStatusBar.m).
 * "auto" hides it when sideways on phones (and foldables), not on tablets, and not on an unfolded iPhone Duo,
 * where the page uses the room around the clock instead (duo.ts).
 */
type Mode = NonNullable<Settings["statusBar"]>;

const android = () => (window as unknown as { ZomelloAndroid?: { setStatusBar?(mode: string): void } }).ZomelloAndroid;

/** The iPhone or iPad app (its own page, or a computer's or server's page shown in it). */
const appleApp = () => isApplePhoneOrTablet && (isMobileApp || inZomelloApp());

/** The app can do it (Android versions before this one can't). */
export const canSetStatusBar = (): boolean => typeof android()?.setStatusBar === "function" || appleApp();

let last: Mode | null = null;
let watching = false;

async function tellApple(mode: Mode): Promise<void> {
  if (!(await waitForAppBridge())) return;
  const { invoke } = await import("@tauri-apps/api/core");
  // An older app without the command: nothing to do.
  await invoke("set_status_bar", { mode: mode === "auto" && isUnfoldedIPhone() ? "show" : mode }).catch(() => {});
}

export function applyStatusBar(mode: Mode = "auto"): void {
  if (typeof android()?.setStatusBar === "function") {
    if (mode === last) return;
    last = mode;
    try {
      android()!.setStatusBar!(mode);
    } catch {
      last = null;
    }
    return;
  }
  if (!appleApp()) return;
  last = mode;
  void tellApple(mode);
  // iPhone and iPad decide again when the phone turns (Android does this itself).
  if (!watching) {
    watching = true;
    let frame = 0;
    window.addEventListener("resize", () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => last && void tellApple(last));
    });
  }
}
