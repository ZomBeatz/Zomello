import { create } from "zustand";
import { isDemo } from "./demo";
import { isServer, me } from "./server";
import { isDesktopApp, notify, openExternal } from "./storage";
import { saveNow, useStore } from "./store";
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
 *
 * The Windows installer, the AppImage and the Mac download can also install the new version themselves
 * (src-tauri/src/update.rs): by default it downloads quietly and goes in when Zomello quits (or now, with
 * Restart now); with "Install updates when I quit Zomello" off, only when the person presses Update now. The
 * other copies (.deb, .rpm, portable zip) get a link straight to their own file on the release.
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

/** One file of the release, for the copies that download it by hand. */
interface Asset { name: string; url: string }
interface Latest {
  version: string;
  url: string;
  /** The release's one-line summary and its first few changes, from its notes (CHANGELOG.md). */
  headline?: string;
  highlights?: string[];
  assets?: Asset[];
}

interface Updates {
  /** The newest release, once known. */
  latest: Latest | null;
  checking: boolean;
  /** The last check failed (offline, or GitHub said no). */
  failed: boolean;
  /** This copy can install the new version itself. */
  canInstall: boolean;
  /** Installing: how far the download is (0 to 100), or the version that's downloaded and waits for a restart. */
  progress: number | null;
  ready: string | null;
  /** How this copy was installed (src-tauri/src/update.rs, install_kind), for the right download link. */
  kind: { kind: string; arch: string } | null;
}
function lastCheck(): { at: number; latest: Updates["latest"] } {
  try {
    const j = JSON.parse(localStorage.getItem(CHECKED) ?? "");
    return { at: Number(j.at) || 0, latest: j.latest?.version && typeof j.latest.url === "string" ? (j.latest as Latest) : null };
  } catch {
    return { at: 0, latest: null };
  }
}
export const useUpdates = create<Updates>(() => ({ latest: lastCheck().latest, checking: false, failed: false, canInstall: false, progress: null, ready: null, kind: null }));

export const updateAvailable = (latest: Updates["latest"]) => !!latest && isNewer(latest.version, __APP_VERSION__);

export async function checkForUpdate(): Promise<Updates["latest"]> {
  useUpdates.setState({ checking: true });
  try {
    const r = await fetch(LATEST, { headers: { Accept: "application/vnd.github+json" }, credentials: "omit", referrerPolicy: "no-referrer" });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    const j = (await r.json()) as { tag_name?: string; html_url?: string; body?: string; assets?: { name?: string; browser_download_url?: string }[] };
    if (!j.tag_name) throw new Error("no version in the answer");
    const assets = (j.assets ?? [])
      .filter((a) => typeof a.name === "string" && a.browser_download_url?.startsWith("https://github.com/"))
      .map((a) => ({ name: a.name!, url: a.browser_download_url! }));
    const latest: Latest = {
      version: j.tag_name.replace(/^v/i, ""),
      url: j.html_url?.startsWith("https://github.com/") ? j.html_url : RELEASES,
      ...summarize(j.body ?? ""),
      assets,
    };
    localStorage.setItem(CHECKED, JSON.stringify({ at: Date.now(), latest }));
    useUpdates.setState({ latest, checking: false, failed: false });
    return latest;
  } catch (e) {
    logLine("warn", `Update check: ${e}`);
    useUpdates.setState({ checking: false, failed: true });
    return null;
  }
}

/** The release notes' bold first line and the labels of their first three changes ("- **Label:** ..."). */
export function summarize(notes: string): { headline?: string; highlights?: string[] } {
  const lines = notes.split(/\r?\n/).map((l) => l.trim());
  const headline = lines.map((l) => /^\*\*([^*].*?)\*\*$/.exec(l)?.[1]).find(Boolean);
  const highlights = lines
    .map((l) => /^[-*] \*\*(.+?)\*\*/.exec(l)?.[1]?.replace(/:$/, "").trim())
    .filter((l): l is string => !!l)
    .slice(0, 3);
  return { headline: headline?.slice(0, 160), highlights };
}

/** The file on the release made for this kind of copy (x64 only; there are no ARM downloads besides the Mac's). */
const FILES: Record<string, { pattern: RegExp; label: string }> = {
  deb: { pattern: /_amd64\.deb$/, label: ".deb" },
  rpm: { pattern: /\.x86_64\.rpm$/, label: ".rpm" },
  portable: { pattern: /_x64-portable\.zip$/, label: ".zip" },
  appimage: { pattern: /_amd64\.AppImage$/, label: "AppImage" },
  nsis: { pattern: /_x64-setup\.exe$/, label: ".exe" },
  msi: { pattern: /_x64-setup\.exe$/, label: ".exe" },
  mac: { pattern: /\.dmg$/, label: ".dmg" },
};
export function fileFor(latest: Latest | null): (Asset & { label: string }) | null {
  const k = useUpdates.getState().kind;
  const f = k && FILES[k.kind];
  if (!f || !latest?.assets || (k.kind !== "mac" && k.arch !== "x86_64")) return null;
  const a = latest.assets.find((x) => f.pattern.test(x.name));
  return a ? { ...a, label: f.label } : null;
}

/** "Download the .deb" straight from the release when there's one for this copy, otherwise the release page. */
export function downloadAction(latest: Latest) {
  const f = fileFor(latest);
  return f ? { label: tr("Download the {file}", { file: f.label }), run: () => openRelease(f.url) } : { label: tr("See what's new"), run: () => openRelease(latest.url) };
}

export const installOnQuit = () => useStore.getState().data.settings.installOnQuit !== false;

export function openRelease(url = useUpdates.getState().latest?.url ?? RELEASES) {
  openExternal(url).catch((e) => logLine("warn", `Update check: couldn't open the browser: ${e}`));
}

/** Downloads the new version (this copy only; see canInstall), then offers the restart. Falls back to the release page. */
export async function downloadUpdate(quiet = false) {
  if (useUpdates.getState().progress !== null || useUpdates.getState().ready) return;
  const toast = useStore.getState().toast;
  useUpdates.setState({ progress: 0 });
  let stop: (() => void) | undefined;
  try {
    const [{ invoke }, { listen }] = await Promise.all([import("@tauri-apps/api/core"), import("@tauri-apps/api/event")]);
    stop = await listen<number>("update-progress", (e) => useUpdates.setState({ progress: e.payload }));
    const version = await invoke<string | null>("download_update");
    if (!version) throw new Error("the release has no update file yet");
    useUpdates.setState({ ready: version });
    const later = installOnQuit();
    await invoke("install_on_quit", { on: later });
    toast(later ? tr("Zomello {version} is downloaded. It's installed when you quit Zomello.", { version }) : tr("Zomello {version} is ready.", { version }), {
      key: "update",
      action: { label: later ? tr("Restart now") : tr("Restart to update"), run: () => void applyUpdate() },
    });
  } catch (e) {
    logLine("warn", `Update: ${e}`);
    // A quiet download that failed: say there's a new version as usual, with Update now to try again.
    if (quiet) {
      const latest = useUpdates.getState().latest;
      if (latest) toast(tr("Zomello {version} is out", { version: latest.version }), { key: "update", action: { label: tr("Update now"), run: () => void downloadUpdate() } });
      return;
    }
    toast(tr("Zomello couldn't download the update. You can get it from GitHub instead."), { key: "update", action: { label: tr("Open GitHub"), run: () => openRelease() } });
  } finally {
    stop?.();
    useUpdates.setState({ progress: null });
  }
}

/** Saves, then puts the new version in place and restarts into it. */
export async function applyUpdate() {
  try {
    await saveNow();
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("apply_update");
  } catch (e) {
    logLine("warn", `Update: ${e}`);
    useStore.getState().toast(tr("Zomello couldn't install the update. You can get it from GitHub instead."), { key: "update", action: { label: tr("Open GitHub"), run: () => openRelease() } });
  }
}

/** Tells you once per new version: a note in the app, and one from your system if notifications are allowed. */
function tell(latest: NonNullable<Updates["latest"]>) {
  const s = useStore.getState();
  if (!updateAvailable(latest) || s.data.settings.skippedVersion === latest.version || localStorage.getItem(TOLD) === latest.version) return;
  localStorage.setItem(TOLD, latest.version);
  const title = tr("Zomello {version} is out", { version: latest.version });
  const { canInstall } = useUpdates.getState();
  // Downloads quietly and says so once it's ready (downloadUpdate), with nothing to press first.
  if (canInstall && installOnQuit()) return void downloadUpdate(true);
  const what = latest.headline ? `${title}: ${latest.headline}` : title;
  s.toast(isServer ? tr("Zomello {version} is out. Update this server to get it.", { version: latest.version }) : what, {
    key: "update",
    action: canInstall ? { label: tr("Update now"), run: () => void downloadUpdate() } : downloadAction(latest),
  });
  if (isDesktopApp && mayPop(s.data.settings, "updates"))
    void notify(title, tr("You have {version}. Settings > About has the link.", { version: __APP_VERSION__ }), () => openRelease(latest.url));
}

/** Checks now if it's been a day, then keeps an eye on it while Zomello stays open. */
export function watchUpdates(): () => void {
  let tried = 0;
  const stops: (() => void)[] = [];
  if (isDesktopApp) {
    void import("@tauri-apps/api/core")
      .then(async ({ invoke }) => {
        if (canCheckUpdates()) useUpdates.setState({ canInstall: await invoke<boolean>("can_update") });
        const [kind, arch] = await invoke<[string, string]>("install_kind");
        useUpdates.setState({ kind: { kind, arch } });
      })
      .catch(() => {});
    stops.push(watchProgramFile(), trayNote());
  }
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
    // Changing "install when I quit" after the download: tell the app too.
    if (a.installOnQuit !== b.installOnQuit && useUpdates.getState().ready)
      void import("@tauri-apps/api/core").then(({ invoke }) => invoke("install_on_quit", { on: a.installOnQuit !== false })).catch(() => {});
  });
  return () => (clearTimeout(t), clearInterval(i), unsub(), stops.forEach((f) => f()));
}

/** Saves, then opens Zomello again as the version now on disk. */
export async function restartApp() {
  await saveNow();
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("restart_app");
}

/**
 * Something else replaced Zomello's program file while it runs (a newer download copied over it, or a package
 * update): this window is still the old version, and opening Zomello again only brings it back. Say so, once.
 */
function watchProgramFile(): () => void {
  let told = false;
  const look = async () => {
    if (told || useUpdates.getState().ready || useUpdates.getState().progress !== null) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      if (!(await invoke<boolean>("program_replaced"))) return;
      told = true;
      useStore.getState().toast(tr("A newer Zomello was installed. Restart to use it."), {
        key: "replaced",
        action: { label: tr("Restart"), run: () => void restartApp().catch((e) => logLine("warn", `Restart: ${e}`)) },
      });
    } catch {
      /* older app without the command */
    }
  };
  const onFocus = () => void look();
  window.addEventListener("focus", onFocus);
  const i = setInterval(look, 30 * 60_000);
  return () => (window.removeEventListener("focus", onFocus), clearInterval(i));
}

const TRAY_TOLD = "zomello-tray-told";

/** The first time closing the window keeps Zomello in the tray, a note from the system says where it went. */
function trayNote(): () => void {
  let stop: (() => void) | undefined;
  let gone = false;
  void import("@tauri-apps/api/event").then(({ listen }) =>
    listen("hid-to-tray", () => {
      if (localStorage.getItem(TRAY_TOLD)) return;
      localStorage.setItem(TRAY_TOLD, "1");
      void notify(
        tr("Zomello is still running"),
        tr("It's in the tray, so reminders keep coming. To quit, use Quit Zomello in the tray menu. Settings > Desktop app turns this off."),
      );
    }).then((f) => (gone ? f() : (stop = f))),
  );
  return () => ((gone = true), stop?.());
}
