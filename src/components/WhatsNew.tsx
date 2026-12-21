import type { ReactNode } from "react";
import { create } from "zustand";
import { AppWindow, ArrowRightLeft, Bot, BellRing, ChevronsUpDown, Columns3, Image, Lightbulb, LayoutTemplate, PanelLeft, Plug, ShieldCheck, Smartphone, Sparkles } from "lucide-react";
import { canSetStatusBar } from "../statusBar";
import { isServer } from "../server";
import { openAccount } from "../social";
import { DiscordMark } from "./DiscordCard";
import { openDiscord } from "../feedback";
import { canCheckUpdates } from "../updates";
import { WHATS_NEW_VERSION, whatsNewDue } from "../whatsNewVersion";
import { useStore } from "../store";
import { featureOn } from "../features";
import { logLine } from "../logs";
import { isDesktopApp, openExternal } from "../storage";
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
      icon: <Smartphone size={18} />,
      title: tr("An easier card on phones"),
      text: tr("Bucket, Priority and the dates now sit right under the card's title, so setting a due date no longer means scrolling past the description."),
    },
    {
      icon: <PanelLeft size={18} />,
      title: tr("More room for your boards"),
      text: tr("On phones, Archive, Settings and Help share one menu at the bottom of the side menu. Settings > Appearance can also turn off the menu rows and top bar buttons you don't use."),
      action: {
        label: tr("Choose what shows"),
        run: () => {
          useStore.getState().navigate({ page: "settings" });
          setTimeout(() => document.getElementById("set-appearance")?.scrollIntoView({ behavior: "smooth", block: "start" }), 300);
        },
      },
    },
    {
      icon: <Smartphone size={18} />,
      title: tr("The status bar steps aside"),
      text: tr("Hold your phone sideways and the status bar hides, so the boards get that room. Swipe down from the top to see it."),
      show: canSetStatusBar,
    },
    {
      icon: <Plug size={18} />,
      title: tr("Access keys for other apps"),
      text: tr("Let another app or an AI helper use the boards and buckets you pick, with only the permissions you give it. Everything a key does is listed, and it turns off with one click."),
      action: {
        label: tr("Make a key"),
        run: () => {
          useStore.getState().navigate({ page: "settings" });
          setTimeout(() => document.getElementById("set-keys")?.scrollIntoView({ behavior: "smooth", block: "start" }), 300);
        },
      },
      show: () => isServer,
    },
    {
      icon: <Image size={18} />,
      title: tr("Photos on phones"),
      text: tr("A picture fills the screen, and Download is easy to tap. Tap the picture for full size, and swipe for the next one."),
    },
    {
      icon: <Lightbulb size={18} />,
      title: tr("Did you know?"),
      text: tr("Home shows a short tip about a feature you may not have found yet. Next tip shows another, and Help has the whole list."),
    },
    {
      icon: <ChevronsUpDown size={18} />,
      title: tr("Next and previous card"),
      text: tr("With a card open, the arrows at the top (or J and K) open the next or previous card on the board, so you can go through a bucket without closing the window."),
    },
    {
      icon: <AppWindow size={18} />,
      title: tr("Servers open in the same window"),
      text: tr("Joining a Zomello Server takes the main window's place, and This computer's boards in the server's sidebar brings you back. Middle-click a server to open it in its own window instead."),
      show: () => isDesktopApp,
    },
    {
      icon: <ShieldCheck size={18} />,
      title: tr("Two-step sign-in"),
      text: tr("Turn it on in Settings > Account: after your password, signing in asks for a code from an authenticator app like Bitwarden, Aegis or Google Authenticator. Backup codes cover a lost phone."),
      action: { label: tr("Turn it on"), run: openAccount },
      show: () => isServer,
    },
    {
      icon: <Smartphone size={18} />,
      title: tr("Ready for two screens"),
      text: tr("On a dual-screen phone or a foldable, the board stays on one screen while a card or the chat opens on the other. Folding, unfolding and turning the phone are all fine while it's open."),
    },
    {
      icon: <Columns3 size={18} />,
      title: tr("Go to bucket"),
      text: tr("On a wide board, Go to bucket at the bottom lists every bucket by name, one click away."),
    },
    {
      icon: <Bot size={18} />,
      title: tr("Ask AI, made simple"),
      text: tr("One window in three steps: pick what you want, copy it into any AI, paste the answer back. You see every change and can untick any before applying. It can add cards, tidy up, or reorganize a whole board."),
      action: { label: tr("Turn on AI tools"), run: () => useStore.getState().navigate({ page: "settings" }) },
      show: () => !featureOn(useStore.getState().data.settings, "ai"),
    },
    {
      icon: <Bot size={18} />,
      title: tr("Ask AI, made simple"),
      text: tr("One window in three steps: pick what you want, copy it into any AI, paste the answer back. You see every change and can untick any before applying. It can add cards, tidy up, or reorganize a whole board. Find Ask AI at the top of every board."),
      show: () => featureOn(useStore.getState().data.settings, "ai"),
    },
    {
      icon: <LayoutTemplate size={18} />,
      title: tr("Plan a board with AI"),
      text: tr("In All templates, or Start with on Home: say what the board is for, answer a few simple questions, and any AI drafts it for you to check."),
    },
    {
      icon: <DiscordMark size={18} />,
      title: tr("Bugs and ideas on Discord"),
      text: tr("Report a bug or request a feature from Help, and see what's planned. Your Zomello version and device are copied for you."),
      action: { label: tr("Join the Discord"), run: openDiscord },
    },
    {
      icon: <ArrowRightLeft size={18} />,
      title: tr("Move or copy cards to other boards"),
      text: tr("Right-click a card (or several selected ones) > Move to board or Copy to board. On a computer, Ctrl C and Ctrl V work too: point at a bucket on any board and paste."),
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
