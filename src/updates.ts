import { create } from "zustand";
import { isDemo } from "./demo";
import { isServer, me } from "./server";
import { isDesktopApp, notify, openExternal } from "./storage";
import { useStore } from "./store";
import { logLine } from "./logs";
import { tr } from "./i18n";
import { mayPop } from "./notifications";
import { whatsNewDue } from "./whatsNewVersion";

/**
 * "A new version is out": once a day Zomello asks GitHub for the newest published release and says so when it's
 * newer. Nothing about the person or their boards is sent; GitHub sees the address the request comes from, as with
 * any website. On unless turned off, and the choice is put in front of people before the first check: in the
 * welcome guide on a new install, in "New in Zomello" after an update, and always in Settings > About.
 *
 * Only for copies that came from GitHub: the Windows, Linux and Mac downloads, and the admins of a Zomello
 * Server (who are the ones who can update it). Never in the store copies (Google Play, App Store, Mac App Store,
 * Microsoft Store), whose rules don't allow pointing to updates elsewhere: the two desktop store builds set
 * ZOMELLO_STORE=1, and phones and tablets never check.
 */

const LATEST = "https://api.github.com/repos/ZomBeatz/Zomello/releases/latest";
const RELEASES = "https://github.com/ZomBeatz/Zomello/releases/latest";
const DAY = 24 * 60 * 60 * 1000;
/** This device's last check (when, and what it found) and the last version it told you about. Not synced: each device checks for itself. */
const CHECKED = "zomello-update-checked";
const TOLD = "zomello-update-told";

export const canCheckUpdates = () => !__STORE_BUILD__ && !isDemo && (isDesktopApp || (isServer && !!me?.isAdmin));

/** Is version a newer than b? "v0.7.10" > "0.7.9"; anything after a dash (0.8.0-beta) is ignored. */
export function isNewer(a: string, b: string): boolean {
  const parts = (v: string) => v.replace(/^v/i, "").split("-")[0].split(".").map((n) => parseInt(n, 10) || 0);
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

interface Updates {
  /** The newest release, once known. */
  latest: { version: string; url: string } | null;
  checking: boolean;
  /** The last check failed (offline, or GitHub said no). */
  failed: boolean;
}
function lastCheck(): { at: number; latest: Updates["latest"] } {
  try {
    const j = JSON.parse(localStorage.getItem(CHECKED) ?? "");
    return { at: Number(j.at) || 0, latest: j.latest?.version && typeof j.latest.url === "string" ? j.latest : null };
  } catch {
    return { at: 0, latest: null };
  }
}
export const useUpdates = create<Updates>(() => ({ latest: lastCheck().latest, checking: false, failed: false }));

export const updateAvailable = (latest: Updates["latest"]) => !!latest && isNewer(latest.version, __APP_VERSION__);

export async function checkForUpdate(): Promise<Updates["latest"]> {
  useUpdates.setState({ checking: true });
  try {
    const r = await fetch(LATEST, { headers: { Accept: "application/vnd.github+json" }, credentials: "omit", referrerPolicy: "no-referrer" });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    const j = (await r.json()) as { tag_name?: string; html_url?: string };
    if (!j.tag_name) throw new Error("no version in the answer");
    const latest = { version: j.tag_name.replace(/^v/i, ""), url: j.html_url?.startsWith("https://github.com/") ? j.html_url : RELEASES };
    localStorage.setItem(CHECKED, JSON.stringify({ at: Date.now(), latest }));
    useUpdates.setState({ latest, checking: false, failed: false });
    return latest;
  } catch (e) {
    logLine("warn", `Update check: ${e}`);
    useUpdates.setState({ checking: false, failed: true });
    return null;
  }
}

export function openRelease(url = useUpdates.getState().latest?.url ?? RELEASES) {
  openExternal(url).catch((e) => logLine("warn", `Update check: couldn't open the browser: ${e}`));
}

/** Tells you once per new version: a note in the app, and one from your system if notifications are allowed. */
function tell(latest: NonNullable<Updates["latest"]>) {
  const s = useStore.getState();
  if (!updateAvailable(latest) || s.data.settings.skippedVersion === latest.version || localStorage.getItem(TOLD) === latest.version) return;
  localStorage.setItem(TOLD, latest.version);
  const title = tr("Zomello {version} is out", { version: latest.version });
  s.toast(isServer ? tr("Zomello {version} is out. Update this server to get it.", { version: latest.version }) : title, {
    key: "update",
    action: { label: tr("See what's new"), run: () => openRelease(latest.url) },
  });
  if (isDesktopApp && mayPop(s.data.settings, "updates"))
    void notify(title, tr("You have {version}. Settings > About has the link.", { version: __APP_VERSION__ }), () => openRelease(latest.url));
}

/** Checks now if it's been a day, then keeps an eye on it while Zomello stays open. */
export function watchUpdates(): () => void {
  let tried = 0;
  const run = async () => {
    const s = useStore.getState().data.settings;
    if (!canCheckUpdates() || s.checkUpdates === false) return;
    // Not before the person has seen the choice (welcome guide, or the "New in Zomello" note after an update).
    if (!s.onboarded || whatsNewDue(s.seenWhatsNew)) return;
    // A failed check (offline) tries again later, not on every change.
    if (Date.now() - tried < 30 * 60_000 && !useUpdates.getState().latest) return;
    tried = Date.now();
    const latest = Date.now() - lastCheck().at > DAY ? await checkForUpdate() : useUpdates.getState().latest;
    if (latest) tell(latest);
  };
  const t = setTimeout(run, 8000);
  const i = setInterval(run, 6 * 60 * 60 * 1000);
  // Turning it back on checks right away; finishing the welcome guide or closing "New in Zomello" lets the first check happen.
  const unsub = useStore.subscribe((s, p) => {
    const a = s.data.settings, b = p.data.settings;
    if (a === b) return;
    if (a.checkUpdates !== false && b.checkUpdates === false) {
      localStorage.removeItem(CHECKED);
      tried = 0;
      void run();
    } else if (a.onboarded !== b.onboarded || a.seenWhatsNew !== b.seenWhatsNew) void run();
  });
  return () => (clearTimeout(t), clearInterval(i), unsub());
}
