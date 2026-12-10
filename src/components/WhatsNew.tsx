import type { ReactNode } from "react";
import { create } from "zustand";
import { AtSign, BellRing, MessagesSquare, Shield, Sparkles, Timer } from "lucide-react";
import { canCheckUpdates } from "../updates";
import { WHATS_NEW_VERSION, whatsNewDue } from "../whatsNewVersion";
import { useStore } from "../store";
import { logLine } from "../logs";
import { openExternal } from "../storage";
import { copyText } from "../clipboard";
import { Modal } from "./ui";
import { tr, trx } from "../i18n";

/**
 * "New in Zomello": a short note shown once after updating to a new version, with the few things worth trying.
 * Update WHATS_NEW's items and WHATS_NEW_VERSION (src/whatsNewVersion.ts) for each release; the full list is the
 * guide's What's new page.
 */
export const WHATS_NEW: {
  version: string;
  items: { icon: ReactNode; title: string; text: string; action?: { label: string; run: () => void }; show?: () => boolean; control?: () => ReactNode }[];
} = {
  version: WHATS_NEW_VERSION,
  items: [
    {
      icon: <AtSign size={18} />,
      title: tr("Mention people, link cards"),
      text: tr("In a comment, type @ for a person or # for a card or board, and pick from the list."),
    },
    {
      icon: <MessagesSquare size={18} />,
      title: tr("Chat next to your board"),
      text: tr("On a Zomello Server, a board can have its own chat. Drag a card into it to talk about it, or turn a message into a card. The owner turns it on in Share."),
    },
    {
      icon: <Shield size={18} />,
      title: tr("Simple permissions, or your own roles"),
      text: tr("Keep it simple, or make roles and choose what each one can do, bucket by bucket. Also in Share."),
    },
    {
      icon: <Timer size={18} />,
      title: tr("Sprints, if you want them"),
      text: tr("Plan a week or two of work and see how far along it is. Off until you turn it on in Settings > Features."),
      action: { label: tr("Go to Settings"), run: () => useStore.getState().navigate({ page: "settings" }) },
    },
    {
      icon: <BellRing size={18} />,
      title: tr("Hear about new versions"),
      text: tr("Zomello checks GitHub once a day and tells you when there's a new version. Nothing about you or your boards is sent. Rather not? Untick it here, or later in Settings > About."),
      control: () => <UpdatesTick />,
      // Only on copies from GitHub (see updates.ts).
      show: canCheckUpdates,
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
