import { useEffect, useState } from "react";
import { useDuo } from "../duo";
import { useStore } from "../store";

/** The time as the phone's own clock writes it: no AM or PM. */
const time = () =>
  new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })
    .formatToParts(new Date())
    .filter((p) => p.type !== "dayPeriod")
    .map((p) => p.value)
    .join("")
    .trim();

/**
 * iPhone Duo, outside screen held sideways: iOS shows no status bar there (in Safari neither), so Zomello shows the
 * time at the top right. Settings > Appearance > Status bar can hide it.
 */
export function DuoClock() {
  const duo = useDuo();
  const mode = useStore((s) => s.data.settings.statusBar ?? "auto");
  const on = duo === "cover-turned" && (mode === "auto" || mode === "show");
  const [now, setNow] = useState(time);
  useEffect(() => {
    if (!on) return;
    const tell = () => setNow(time());
    tell();
    const tick = setInterval(tell, 1000);
    document.addEventListener("visibilitychange", tell);
    return () => {
      clearInterval(tick);
      document.removeEventListener("visibilitychange", tell);
    };
  }, [on]);
  return on ? <time className="duo-clock">{now}</time> : null;
}
