import { useEffect, useState } from "react";
import { useStore } from "./store";
import type { Settings, SideItem, TopButton } from "./types";

/**
 * How much of the side menu and the phone's top bar shows (Settings > Appearance > Side menu and Top bar).
 * Phones and short screens (a phone or foldable held sideways) have little room, so by default Archive,
 * Settings and Help share one menu there; bigger screens keep them as rows unless you choose otherwise.
 */
// A touch screen up to 720px tall counts too: a dual-screen or folding phone held sideways is about 645px tall
// (the iPhone Duo), and its status bar takes 80px more of that. Computers (a mouse) keep the rows at that height.
export const TIGHT_QUERY = "(max-width: 680px), (max-height: 560px), (max-height: 720px) and (pointer: coarse)";

/** A phone-sized or short screen, kept up to date. */
export function useTightScreen(): boolean {
  const [tight, setTight] = useState(() => window.matchMedia(TIGHT_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(TIGHT_QUERY);
    const h = () => setTight(mq.matches);
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, []);
  return tight;
}

/** A short screen: a phone or foldable held sideways. The side menu's places then share one row of icons. */
export const SHORT_QUERY = "(max-height: 560px), (max-height: 720px) and (pointer: coarse)";

export function useShortScreen(): boolean {
  const [short, setShort] = useState(() => window.matchMedia(SHORT_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(SHORT_QUERY);
    const h = () => setShort(mq.matches);
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, []);
  return short;
}

/** Archive, Settings and Help in one menu: "on", "off", or by default on phones and short screens. */
export function footMenuOn(setting: Settings["footMenu"], tight: boolean): boolean {
  return setting === "on" || (setting !== "off" && tight);
}

export function useFootMenu(): boolean {
  const setting = useStore((s) => s.data.settings.footMenu);
  return footMenuOn(setting, useTightScreen());
}

/** Is this side menu row shown? */
export const sideShown = (settings: Pick<Settings, "sideHidden">, item: SideItem): boolean => !settings.sideHidden?.includes(item);

/** The top bar's hidden buttons. Before there was a choice for it, hiding Quick add in the side menu hid it here too. */
export function topHidden(settings: Pick<Settings, "sideHidden" | "topHidden">): TopButton[] {
  return settings.topHidden ?? (settings.sideHidden?.includes("quickadd") ? ["quickadd"] : []);
}

/** Turn one entry of a hidden list on or off. */
export function toggled<T>(list: T[] | undefined, item: T, show: boolean): T[] {
  const now = list ?? [];
  return show ? now.filter((x) => x !== item) : now.includes(item) ? now : [...now, item];
}
