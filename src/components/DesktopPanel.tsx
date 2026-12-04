import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AppWindow } from "lucide-react";
import { useStore } from "../store";
import { tr } from "../i18n";

/** Settings → Desktop app: keep running in the tray, start at login. */
export function DesktopPanel() {
  const bg = useStore((s) => s.data.settings.runInBackground);
  const [autostart, setAutostart] = useState<boolean | null>(null);
  /** Installed from the Microsoft Store: Windows' own Startup list decides. */
  const [store, setStore] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void invoke<boolean>("get_autostart").then(setAutostart).catch(() => setAutostart(false));
    void invoke<boolean>("store_package").then(setStore).catch(() => setStore(false));
  }, []);

  const setBackground = async (on: boolean) => {
    setError("");
    try {
      await invoke("set_background_mode", { enabled: on });
      useStore.getState().updateSettings({ runInBackground: on });
      if (on) useStore.getState().toast(tr("Closing the window now keeps Zomello running in the tray"));
    } catch (e) {
      setError(String(e));
    }
  };
  const setLogin = async (on: boolean) => {
    setError("");
    try {
      await invoke("set_autostart", { enabled: on });
      setAutostart(on);
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <section className="panel" id="set-desktop">
      <h3>
        <AppWindow size={15} />{" "}{tr("Desktop app")}
      </h3>
      <label className="check-row">
        <input type="checkbox" checked={bg} onChange={(e) => void setBackground(e.target.checked)} />
        <span>
          {tr("Keep running in the tray when I close the window")}
          <small className="muted">
            {tr("Phones and tablets stay connected and reminders keep coming. Open or quit Zomello from its tray icon.")}
          </small>
        </span>
      </label>
      {store ? (
        <p className="small muted">
          <b>{tr("Start Zomello when I log in:")}</b>{" "}
          {/Macintosh/.test(navigator.userAgent)
            ? tr("turn it on in macOS: System Settings → General → Login Items → + → Zomello.")
            : tr("turn it on in Windows: Settings → Apps → Startup → Zomello.")}
        </p>
      ) : (
        <label className="check-row">
          <input type="checkbox" checked={!!autostart} disabled={autostart === null} onChange={(e) => void setLogin(e.target.checked)} />
          <span>
            {tr("Start Zomello when I log in")}
            <small className="muted">{bg ? tr("It starts quietly in the tray.") : tr("Turn on the option above to have it start quietly in the tray.")}</small>
          </span>
        </label>
      )}
      {error && <p className="small danger-text">{error}</p>}
    </section>
  );
}
