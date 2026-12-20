import { invoke } from "@tauri-apps/api/core";
import { planLink, runsWhenOpened } from "./safeOpen";
import { isRemote, remoteFileUrl, remoteLoad, remoteSave, remoteUpload } from "./remote";
import { fileUrl as serverFileUrl, isServer, loadData as serverLoad, serverShrinksPhotos, upload as serverUpload } from "./server";
import { tr } from "./i18n";
import { photoType, shrinkingHere, shrinkPhoto } from "./photos";

/** True when running inside the Tauri shell; false in a plain browser (vite dev). */
/**
 * The app's own page has Tauri's bridge. So may a computer's or server's page shown inside the phone app,
 * but that page isn't the app (its boards live elsewhere), so it doesn't count as "in Tauri" here.
 */
export const hasAppBridge = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export const inTauri = hasAppBridge() && !("__ZOMELLO_REMOTE__" in window) && !("__ZOMELLO_SERVER__" in window);

/**
 * On a page loaded from your computer or a server, Android adds the app's bridge a moment after the
 * page starts. Wait for it (briefly) before deciding we're not inside the app.
 */
export async function waitForAppBridge(ms = 3000): Promise<boolean> {
  for (let waited = 0; !hasAppBridge() && waited < ms; waited += 100) await new Promise((r) => setTimeout(r, 100));
  return hasAppBridge();
}

/** The Android / iPhone / iPad app (one window, no tray, no phone server). */
export const isMobileApp =
  inTauri &&
  typeof navigator !== "undefined" &&
  (/Android|iPhone|iPad/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

/** The Windows / macOS / Linux app: windows, tray, start at login, phone & tablet access. */
export const isDesktopApp = inTauri && !isMobileApp;

/** A phone or tablet (the app, or a browser on one): files go to the share sheet rather than a folder. */
export const isPhoneOrTablet =
  isMobileApp ||
  (typeof navigator !== "undefined" &&
    (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)));

/** iPhone or iPad (the app, or a browser on one). iPads say "Macintosh" but have a touch screen. */
export const isApplePhoneOrTablet =
  typeof navigator !== "undefined" &&
  (/iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

/** What the phone app calls the device it runs on: "This iPad", "Boards on this tablet", "Match my phone". */
export const deviceWord: "iPad" | "tablet" | "phone" =
  typeof navigator === "undefined"
    ? "phone"
    : /iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
      ? "iPad"
      : /Android/.test(navigator.userAgent) && !/Mobile/.test(navigator.userAgent)
        ? "tablet"
        : "phone";

/**
 * Hand a file to the system share sheet (Messages, Mail, Files, AirDrop…) when there is one.
 * "later" means the browser wants a fresh tap first (preparing the file took a moment).
 */
/** Android app: its own Save dialog and share sheet (the app's browser has neither). */
interface AndroidFiles {
  saveFile?(base64: string, name: string): void;
  /** Save a file from the page's own server, or one of the app's own attached files: streamed, any size. */
  saveFromUrl?(url: string, name: string): void;
  saveFromPath?(path: string, name: string): void;
  shareFile?(base64: string, name: string): void;
  viewFile?(base64: string, name: string): void;
  setAppIcon?(style: string): void;
}
const androidFiles = () => (window as unknown as { ZomelloAndroid?: AndroidFiles }).ZomelloAndroid;
export const canSaveOnAndroid = () => !!androidFiles()?.saveFile;

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

type Saved = "saved" | "cancelled" | "failed";

/** Android app: start a save, and wait for the answer from the system's Save dialog. */
function androidSave(start: () => void | Promise<void>): Promise<Saved> {
  return new Promise((resolve) => {
    const on = (e: Event) => {
      window.removeEventListener("zomello-file-saved", on);
      resolve((e as CustomEvent<Saved>).detail);
    };
    window.addEventListener("zomello-file-saved", on);
    Promise.resolve()
      .then(start)
      .catch(() => {
        window.removeEventListener("zomello-file-saved", on);
        resolve("failed");
      });
  });
}

/** Android app: the system's Save dialog. Resolves "saved", "cancelled" or "failed". */
export const saveOnAndroid = (bytes: Uint8Array, name: string): Promise<Saved> => androidSave(() => androidFiles()!.saveFile!(toBase64(bytes), name));

/**
 * "Download" for an attached file: Android's Save dialog, the share sheet on iPhone and iPad (Save to Files),
 * the Downloads folder in the desktop app, or the browser's own download.
 */
export async function saveStoredFile(url: string, name: string): Promise<void> {
  const src = storedSrc(url);
  const { useStore } = await import("./store");
  const toast = (text: string) => useStore.getState().toast(text, { key: "save-file" });
  const android = androidFiles();
  if (android?.saveFile) {
    let r: Saved;
    // Straight from the server or from the app's own files when this version of the app can (any size).
    if (!inTauri && android.saveFromUrl) r = await androidSave(() => android.saveFromUrl!(new URL(src, location.href).href, name));
    else if (inTauri && !isRemote && android.saveFromPath) r = await androidSave(async () => android.saveFromPath!(await invoke<string>("attachment_abs_path", { rel: url }), name));
    else {
      const res = await fetch(src).catch(() => null);
      if (!res?.ok) return toast(tr("Couldn't get that file."));
      r = await saveOnAndroid(new Uint8Array(await res.arrayBuffer()), name);
    }
    if (r === "saved") toast(tr("Saved “{name}”", { name }));
    else if (r === "failed") toast(tr("Android couldn't save the file there"));
    return;
  }
  if (!inTauri && !isPhoneOrTablet) {
    const a = Object.assign(document.createElement("a"), { href: src, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    return;
  }
  const res = await fetch(src).catch(() => null);
  if (!res?.ok) return toast(tr("Couldn't get that file."));
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (isPhoneOrTablet) {
    const file = new File([bytes as BlobPart], name, { type: res.headers.get("content-type") || "application/octet-stream" });
    const r = await shareFile(file);
    if (r === "later") useStore.getState().toast(tr("“{name}” is ready.", { name }), { key: "save-file", action: { label: tr("Share"), run: () => void shareFile(file) } });
    else if (r === "unsupported") toast(tr("This device can't save files from here. Use Open in… instead."));
    return;
  }
  const path = await invoke<string>("export_bytes", bytes, { headers: { "x-name": encodeURIComponent(name) } });
  useStore.getState().toast(tr("Saved in Downloads: {name}", { name: path.split(/[\\/]/).pop() ?? name }), {
    key: "save-file",
    action: { label: tr("Show"), run: () => void import("@tauri-apps/plugin-opener").then((o) => o.revealItemInDir(path)) },
  });
}

/**
 * The app icon of a style ("classic", "bassdrop", "partycat"): Android switches its launcher icon, iPhone/iPad
 * their alternate icon, computers the window and tray icon (see app_icon.rs).
 */
export async function setAppIcon(style: string): Promise<void> {
  const android = androidFiles();
  if (android?.setAppIcon) return android.setAppIcon(style);
  if (!inTauri) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_app_icon", { style }).catch(() => {});
}

/** Android app: hand a file to another app (email, chat, Drive…). */
export const shareOnAndroid = (bytes: Uint8Array, name: string) => androidFiles()?.shareFile?.(toBase64(bytes), name);

export async function shareFile(file: File): Promise<"shared" | "unsupported" | "later"> {
  if (!navigator.canShare?.({ files: [file] })) return "unsupported";
  try {
    await navigator.share({ files: [file], title: file.name });
  } catch (e) {
    if (e instanceof DOMException && e.name === "NotAllowedError") return "later";
    if (!(e instanceof DOMException && e.name === "AbortError")) throw e; // AbortError: closed the sheet
  }
  return "shared";
}

const LS_KEY = "zomello-data";
const LEGACY_LS_KEY = "planwise-data";

export async function loadRaw(): Promise<string | null> {
  if (isServer) return serverLoad();
  if (isRemote) return remoteLoad();
  if (inTauri) {
    return (await invoke<string | null>("load_data")) ?? null;
  }
  try {
    return localStorage.getItem(LS_KEY) ?? localStorage.getItem(LEGACY_LS_KEY);
  } catch {
    return null;
  }
}

export async function saveRaw(json: string): Promise<void> {
  if (isRemote) return remoteSave(json);
  if (inTauri) return invoke("save_data", { data: json });
  try {
    localStorage.setItem(LS_KEY, json);
  } catch {
    /* storage unavailable: nothing else we can do in a browser */
  }
}

/**
 * Returns the path written (desktop app), the downloaded file name (browser), or null when it went to
 * the share sheet on a phone or tablet (nothing more to say then).
 */
export async function exportFile(json: string, fileName: string, onShareLater?: (share: () => void) => void): Promise<string | null> {
  if (canSaveOnAndroid()) {
    const r = await saveOnAndroid(new TextEncoder().encode(json), fileName);
    if (r === "failed") throw new Error(tr("Android couldn't save the file there"));
    return r === "saved" ? fileName : null;
  }
  if (isPhoneOrTablet) {
    const file = new File([json], fileName, { type: "application/json" });
    const r = await shareFile(file);
    if (r === "shared") return null;
    if (r === "later" && onShareLater) {
      onShareLater(() => void shareFile(file));
      return null;
    }
  }
  if (inTauri) return invoke<string>("export_data", { data: json, fileName });
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: fileName });
  a.click();
  URL.revokeObjectURL(url);
  return fileName;
}

export interface BackupInfo {
  timestamp: number;
  size: number;
}

export async function listBackups(): Promise<BackupInfo[]> {
  return inTauri ? invoke<BackupInfo[]>("list_backups") : [];
}

export async function readBackup(timestamp: number): Promise<string> {
  return invoke<string>("read_backup", { timestamp });
}

export async function dataLocation(): Promise<string> {
  if (isServer) return tr("On your Zomello Server (an admin can back it up from the Admin page)");
  if (isRemote) return tr("On your computer (this device is connected to it)");
  return inTauri ? invoke<string>("data_location") : tr("Browser localStorage (dev mode)");
}

export { fileUrlToPath } from "./safeOpen";

async function say(text: string) {
  const { useStore } = await import("./store");
  useStore.getState().toast(text, { key: "open-link" });
}

/**
 * Opens a link from a card or note: web, mail and phone links in their apps; a file on this computer
 * unless it's a program or script (that one is only shown in its folder). See safeOpen.ts.
 */
export async function openExternal(target: string): Promise<void> {
  const plan = planLink(target);
  if (!inTauri) {
    if (plan.kind !== "web") return void say(tr("Files on your computer open from the Zomello app."));
    // A server's (or computer's) page shown inside the phone app: the phone's web view ignores new windows,
    // so the app hands the link to the phone's browser, mail or phone app (places.json allows just that).
    if (hasAppBridge()) {
      try {
        const { openUrl } = await import("@tauri-apps/plugin-opener");
        return await openUrl(plan.url);
      } catch {
        // Not allowed here (a computer's server window): the window opens it below.
      }
    }
    window.open(plan.url, "_blank", "noopener");
    return;
  }
  const { openUrl, openPath, revealItemInDir } = await import("@tauri-apps/plugin-opener");
  switch (plan.kind) {
    case "web":
      return openUrl(plan.url);
    case "file":
      return openPath(plan.path);
    case "runs":
      void say(tr("That file runs a program, so Zomello shows it in its folder instead of opening it."));
      return revealItemInDir(plan.path).catch(() => void say(tr("Couldn't find that file.")));
    case "refused":
      void say(plan.why);
  }
}

// ---- Stored attachments ----

/** Copy a file into Zomello's storage. Returns the value to keep in `Attachment.url`. */
export async function storeFile(file: File): Promise<string> {
  return (await storeFileInfo(file)).url;
}

/** Copy a file into Zomello's storage, a big photo made smaller first (see photos.ts): where it's kept, and its size and type. */
export async function storeFileInfo(file: File): Promise<{ url: string; size: number; mime: string }> {
  if (isServer ? serverShrinksPhotos() : shrinkingHere()) file = await shrinkPhoto(file);
  return { url: await keep(file), size: file.size, mime: file.type };
}

async function keep(file: File): Promise<string> {
  if (isServer) return serverUpload(file, { asIs: true });
  if (isRemote) return remoteUpload(file);
  if (inTauri) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return invoke<string>("save_attachment", bytes, { headers: { "x-name": encodeURIComponent(file.name) } });
  }
  // Browser dev mode: inline as a data URL.
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** Copy a file into storage by its path (drops from a file manager only give us the path). */
export async function storeFromPath(path: string): Promise<{ rel: string; name: string; size: number }> {
  const name = path.split(/[\\/]/).pop() || "file";
  // A big photo goes through the app so it can be made smaller; everything else is copied as it is.
  if (shrinkingHere() && photoType({ name, type: "" })) {
    try {
      const f = await fileFromPath(path);
      const small = await shrinkPhoto(new File([f], name, { type: photoType({ name, type: "" })! }));
      if (small.size < f.size) return { rel: await storeFile(small), name, size: small.size };
    } catch {
      /* copy it as it is */
    }
  }
  return invoke("store_file_from_path", { path });
}

/** Turn a dropped file path into a File (desktop app only). */
export async function fileFromPath(path: string): Promise<File> {
  const buf = await invoke<ArrayBuffer>("read_dropped_file", { path });
  return new File([buf], path.split(/[\\/]/).pop() || "file");
}

/** URL the webview can display for a stored file (images, previews). */
export function storedSrc(url: string): string {
  if (url.startsWith("data:")) return url;
  if (isServer) return /^[a-z]+:/i.test(url) ? url : serverFileUrl(url);
  if (isRemote) return /^[a-z]+:/i.test(url) ? url : remoteFileUrl(url);
  if (!inTauri) return url;
  // Served by the app itself (see `serve_attachment` in lib.rs); Windows' webview needs the http form.
  const path = url.split("/").map(encodeURIComponent).join("/");
  // `npm run app` serves the page from the Vite dev server, which can't load zfile:// — it serves them itself.
  if (location.protocol.startsWith("http") && location.port) return `/__zfile/${path}`;
  // Windows' and Android's webviews serve the app's own addresses as http://<name>.localhost.
  return isWindows || isAndroid ? `http://zfile.localhost/${path}` : `zfile://localhost/${path}`;
}

export const isWindows = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
const isAndroid = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

/** Open a stored file with the system's default app. */
export async function openStored(url: string): Promise<void> {
  // Android app (its own boards, or a computer's or server's page in it): Android can't open a file by its
  // path, and the app's browser ignores new windows, so the file is handed to an app that can show it.
  const android = androidFiles();
  if (android?.viewFile) {
    const name = decodeURIComponent(url.split("/").pop() || "file");
    if (runsWhenOpened(name)) return void say(tr("That file runs a program, so Zomello won't open it here."));
    const r = await fetch(storedSrc(url)).catch(() => null);
    if (!r?.ok) return void say(tr("Couldn't open that file."));
    return android.viewFile(toBase64(new Uint8Array(await r.arrayBuffer())), name);
  }
  if (!inTauri) return void window.open(storedSrc(url), "_blank", "noopener");
  const abs = await invoke<string>("attachment_abs_path", { rel: url });
  const { openPath, revealItemInDir } = await import("@tauri-apps/plugin-opener");
  // An attached program or script (someone else may have attached it) is shown, never run.
  if (runsWhenOpened(abs)) {
    void say(tr("That file runs a program, so Zomello shows it in its folder instead of opening it."));
    return revealItemInDir(abs);
  }
  return openPath(abs);
}

/** Delete stored files that nothing references any more. Returns how many were removed. */
export async function cleanupStoredFiles(referenced: Set<string>): Promise<number> {
  if (!inTauri) return 0;
  const all = await invoke<string[]>("list_attachments");
  const orphans = all.filter((p) => !referenced.has(p));
  for (const rel of orphans) await invoke("delete_attachment", { rel });
  return orphans.length;
}

// ---- Notifications ----
/** A notification from the system. `onClick` (in a browser) runs when it's clicked. See notifications.ts for when. */
/** May Zomello show notifications here? "unsupported": not in this browser. */
export function notifyPermission(): NotificationPermission | "unsupported" {
  if (inTauri) return "granted";
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

/** Ask to show notifications: call it from a click. Returns the answer. */
export async function askToNotify(): Promise<NotificationPermission | "unsupported"> {
  if (inTauri) {
    const n = await import("@tauri-apps/plugin-notification");
    if (await n.isPermissionGranted()) return "granted";
    return (await n.requestPermission()) === "granted" ? "granted" : "denied";
  }
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "default") await Notification.requestPermission();
  return Notification.permission;
}

type NotificationPlugin = typeof import("@tauri-apps/plugin-notification");

/**
 * Desktop app: what a click on each notification this window showed does. The notification plugin tells every
 * window about every click, so each one only acts on its own.
 */
const clicks = new Map<number, () => void>();
let listening: Promise<unknown> | null = null;

/** Remember what a click does, and get the id to show the notification with. */
async function onDesktopClick(n: NotificationPlugin, run: () => void): Promise<number> {
  // The plugin only reports clicks on notifications shown while someone listens.
  listening ??= n
    .onAction(async (e) => {
      const id = e.notification?.id;
      const go = typeof id === "number" ? clicks.get(id) : undefined;
      if (!go) return;
      clicks.delete(id!);
      // In front, even when it was in the tray or minimized.
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const w = getCurrentWindow();
      await w.show().catch(() => {});
      await w.unminimize().catch(() => {});
      await w.setFocus().catch(() => {});
      go();
    })
    .catch(() => null);
  await listening;
  const id = 1 + Math.floor(Math.random() * 2 ** 30);
  clicks.set(id, run);
  if (clicks.size > 100) clicks.delete(clicks.keys().next().value!);
  return id;
}

/** Show a notification. A click brings Zomello to the front and runs `onClick` (in the desktop app and browsers). */
export async function notify(title: string, body: string, onClick?: () => void): Promise<void> {
  if (isRemote) return; // reminders come from the computer
  if (inTauri) {
    const n = await import("@tauri-apps/plugin-notification");
    let ok = await n.isPermissionGranted();
    if (!ok) ok = (await n.requestPermission()) === "granted";
    if (!ok) return;
    // Android: Zomello's own status-bar icon (res/drawable/ic_stat_zomello.xml); other systems ignore it.
    if (isMobileApp) n.sendNotification({ title, body, icon: "ic_stat_zomello", iconColor: "#2580C3" });
    else n.sendNotification({ title, body, id: await onDesktopClick(n, onClick ?? (() => {})) });
    return;
  }
  // Browsers: only once allowed. Asking happens from a click (askToNotify): browsers ignore an ask out of the blue,
  // or count it as a "no".
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const n = new Notification(title, { body });
  n.onclick = () => {
    window.focus();
    onClick?.();
    n.close();
  };
}
