import { useEffect, useState } from "react";
import { RadioTower, Wifi, WifiOff, Zap } from "lucide-react";
import { useDuo } from "../duo";
import { useStore } from "../store";
import { waitForAppBridge } from "../storage";
import { tr } from "../i18n";

interface Info {
  /** 0-100, or -1 when the phone doesn't say (the Simulator). */
  battery: number;
  charging: boolean;
  network: "wifi" | "cellular" | "other" | "none" | "";
}

/** The time as the phone's own clock writes it: no AM or PM. */
const time = () =>
  new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })
    .formatToParts(new Date())
    .filter((p) => p.type !== "dayPeriod")
    .map((p) => p.value)
    .join("")
    .trim();

/**
 * iPhone Duo, outside screen held sideways: iOS never shows the clock, battery and connection there, so Zomello does,
 * at the top right. (How strong the signal is, iOS doesn't tell apps.) Settings > Appearance > Status bar can hide it.
 */
export function DuoClock() {
  const duo = useDuo();
  const mode = useStore((s) => s.data.settings.statusBar ?? "auto");
  const on = duo === "cover-turned" && (mode === "auto" || mode === "show");
  const [now, setNow] = useState(time);
  const [info, setInfo] = useState<Info | null>(null);
  useEffect(() => {
    if (!on) return;
    let stopped = false;
    const read = async () => {
      setNow(time());
      if (!(await waitForAppBridge())) return;
      const { invoke } = await import("@tauri-apps/api/core");
      // An older app without the command: just the time.
      const json = await invoke<string | null>("status_info").catch(() => null);
      if (json && !stopped) setInfo(JSON.parse(json) as Info);
    };
    void read();
    // The connection is known a moment after the first question.
    const soon = setTimeout(() => void read(), 1000);
    const tick = setInterval(() => void read(), 10_000);
    const seen = () => document.visibilityState === "visible" && void read();
    document.addEventListener("visibilitychange", seen);
    return () => {
      stopped = true;
      clearTimeout(soon);
      clearInterval(tick);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [on]);
  if (!on) return null;
  const net = info?.network;
  return (
    <div className="duo-clock">
      <b>{now}</b>
      <span>
        {net === "wifi" && <Wifi size={15} aria-label={tr("Wi-Fi")} />}
        {net === "cellular" && <RadioTower size={15} aria-label={tr("Mobile data")} />}
        {net === "none" && <WifiOff size={15} aria-label={tr("Offline")} />}
        {info && info.battery >= 0 && (
          <span className={`duo-battery ${info.battery <= 20 && !info.charging ? "low" : ""}`} aria-label={tr("Battery {n}%", { n: info.battery })}>
            {info.charging && <Zap size={9} fill="currentColor" />}
            {info.battery}
          </span>
        )}
      </span>
    </div>
  );
}
