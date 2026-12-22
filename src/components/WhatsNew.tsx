import type { ReactNode } from "react";
import { create } from "zustand";
import { BellRing, Download, Smartphone, Sparkles } from "lucide-react";
import { canCheckUpdates, isNewer, useUpdates } from "../updates";
import { WHATS_NEW_VERSION, whatsNewDue } from "../whatsNewVersion";
import { useStore } from "../store";
import { logLine } from "../logs";
import { openExternal } from "../storage";
import { copyText } from "../clipboard";
import { Modal } from "./ui";
import { tr, trx } from "../i18n";

/**
 * "New in Zomello": a short note shown once after updating to a new version, with the few things worth trying.
 * Replace WHATS_NEW's items (two or three, only this version's) and WHATS_NEW_VERSION (src/whatsNewVersion.ts) for
 * each release; "See everything new" opens the guide's What's new page for the rest.
 */
export const WHATS_NEW: {
  version: string;
  items: { icon: ReactNode; title: string; text: string; action?: { label: string; run: () => void }; show?: () => boolean; control?: () => ReactNode }[];
} = {
  version: WHATS_NEW_VERSION,
  items: [
    {
      icon: <Download size={18} />,
      title: tr("Updates from inside the app"),
      text: tr("From the next version on, Zomello updates itself: press Update now when it says there's a new version, then Restart to update."),
      // Only copies that can replace themselves (the Windows installer, the AppImage and the Mac download).
      show: () => useUpdates.getState().canInstall,
    },
    {
      icon: <Smartphone size={18} />,
      title: tr("List and Calendar on phones"),
      text: tr("List shows each card as a row, and Month shows a dot for each card with the day you tap underneath. Press and hold a card for a shorter menu."),
    },
    {
      icon: <BellRing size={18} />,
      title: tr("Hear about new versions"),
      text: tr("Zomello checks GitHub once a day and tells you when there's a new version. Nothing about you or your boards is sent. Rather not? Untick it here, or later in Settings > About."),
      control: () => <UpdatesTick />,
      // Only on copies from GitHub (see updates.ts), and only for people who haven't had this choice yet (it came in 0.7.0).
      show: () => canCheckUpdates() && isNewer("0.7.0", useStore.getState().data.settings.seenWhatsNew ?? "0"),
    },
  ],
};

const GUIDE_WHATS_NEW = "https://docs.zombeatzmedia.com/zomello/whats-new";

/** "Tell me when there's a new version", for the welcome guide and "New in Zomello". */
export function UpdatesTick() {
  const on = useStore((s) => s.data.settings.checkUpdates !== false);
  return (
    <label className="check-row small">
      <input type="checkbox" checked={on} onChange={(e) => useStore.getState().updateSettings({ checkUpdates: e.target.checked })} />
      {tr("Tell me when there's a new version")}
    </label>
  );
}

export const useWhatsNew = create<{ open: boolean }>(() => ({ open: false }));
export const openWhatsNew = () => useWhatsNew.setState({ open: true });

export { whatsNewDue };

/** Opens the guide's full list. If the browser doesn't open, say so and offer the link instead of doing nothing. */
function seeEverything(close: () => void) {
  close();
  openExternal(GUIDE_WHATS_NEW).catch((e) => {
    logLine("warn", `What's new: couldn't open the guide: ${e}`);
    useStore.getState().toast(tr("Couldn't open your browser."), { action: { label: tr("Copy link"), run: () => void copyText(GUIDE_WHATS_NEW, tr("Link copied.")) } });
  });
}

export function WhatsNew() {
  const close = () => {
    useWhatsNew.setState({ open: false });
    useStore.getState().updateSettings({ seenWhatsNew: WHATS_NEW.version });
  };
  return (
    <Modal onClose={close} width={520} className="whats-new">
      <header className="whats-new-head">
        <Sparkles size={20} />
        <h2>{trx("New in Zomello {version}", { version: WHATS_NEW.version })}</h2>
      </header>
      <ul className="whats-new-list">
        {WHATS_NEW.items.filter((it) => !it.show || it.show()).map((it) => (
          <li key={it.title}>
            <span className="whats-new-icon">{it.icon}</span>
            <div>
              <b>{it.title}</b>
              <p className="muted">{it.text}</p>
              {it.control?.()}
              {it.action && (
                <button
                  className="btn sm"
                  onClick={() => {
                    close();
                    it.action!.run();
                  }}
                >
                  {it.action.label}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <div className="row end gap whats-new-foot">
        <button className="btn ghost" onClick={() => seeEverything(close)}>
          {tr("See everything new")}
        </button>
        <button className="btn primary" onClick={close}>
          {tr("Got it")}
        </button>
      </div>
    </Modal>
  );
}
