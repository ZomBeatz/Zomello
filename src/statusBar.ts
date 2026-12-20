import type { Settings } from "./types";

/**
 * Android app: show or hide the phone's status bar (Settings > Appearance > Status bar). Zomello keeps room
 * for it at the top, and on some phones and foldables it is tall and mostly empty, which costs a lot of the
 * screen when the phone is held sideways. Hidden, a swipe down from the top shows it for a moment.
 * MainActivity.setStatusBar does the work; "auto" hides it when sideways on phones and foldables.
 */
type Mode = NonNullable<Settings["statusBar"]>;

const android = () => (window as unknown as { ZomelloAndroid?: { setStatusBar?(mode: string): void } }).ZomelloAndroid;

/** The Android app can do it (versions before this one can't). */
export const canSetStatusBar = (): boolean => typeof android()?.setStatusBar === "function";

let last: Mode | null = null;

export function applyStatusBar(mode: Mode = "auto"): void {
  if (mode === last || !canSetStatusBar()) return;
  last = mode;
  try {
    android()!.setStatusBar!(mode);
  } catch {
    last = null;
  }
}
