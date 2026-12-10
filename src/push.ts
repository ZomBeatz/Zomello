import { invoke } from "@tauri-apps/api/core";
import { api, isServer } from "./server";
import { askToNotify, hasAppBridge, isApplePhoneOrTablet } from "./storage";
import { tr } from "./i18n";

/**
 * Notifications while Zomello is closed, on a Zomello Server (server/src/push.rs). This device signs up with:
 *  - a browser: its push subscription (the server sends to the browser's push service itself);
 *  - the Android app: its Firebase token; the iPhone / iPad app: its Apple token. Those go through ZomBeatz
 *    Media's relay, so each phone also makes a key the server locks the notifications with: only the phone
 *    can read them (MainActivity/PushService on Android, NotificationService on iPhone and iPad).
 * It also sends its wording in the person's language and its time zone (quiet hours).
 * While this device gets them, Zomello doesn't show news as notifications itself (notifications.ts `tell`).
 */

export type PushWay = "web" | "android" | "ios";

interface AndroidPush {
  pushStart?(): void;
  pushToken?(): string;
  pushKey?(id: string, key: string): void;
  takePushLink?(): string | null;
}
const android = () => (typeof window === "undefined" ? undefined : (window as unknown as { ZomelloAndroid?: AndroidPush }).ZomelloAndroid);

/** How this device gets notifications while Zomello is closed, if it can. */
export function pushWay(): PushWay | null {
  if (!isServer || typeof window === "undefined") return null;
  if (android()?.pushStart) return "android";
  if (hasAppBridge()) return isApplePhoneOrTablet ? "ios" : null; // the desktop app shows them while it runs
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window && window.isSecureContext) return "web";
  return null;
}

/** Why this device can't (for Settings). */
export function noPushReason(): string {
  if (hasAppBridge()) return tr("The desktop app shows notifications while it runs. It can stay in the tray (Settings > Desktop app).");
  if (typeof window !== "undefined" && !window.isSecureContext) return tr("This browser only allows them on a secure (https) address of the server.");
  return tr("This browser can't get notifications while Zomello is closed.");
}

interface Saved {
  /** This device's id on the server (it also names the phone's key). */
  id: string;
  /** The phone's key, base64. */
  key: string;
  on: boolean;
}
const KEY = "zomello-push";

function saved(): Saved | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}
function save(s: Saved) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new Event(PUSH_EVENT));
}
export const PUSH_EVENT = "zomello:push";

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const t = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i);
  return out;
}
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const newSaved = (): Saved => ({ id: b64(random(12)).replace(/[+/=]/g, "x"), key: b64(random(32)), on: false });

/** This device gets notifications while Zomello is closed (so Zomello doesn't show them itself as well). */
export const pushActive = () => pushWay() !== null && saved()?.on === true;
/** Turned on here before (it signs up again each time Zomello starts). */
export const pushChosen = () => saved()?.on ?? null;

/** The words of each kind of notification, in this person's language (the server fills in names and titles). */
export function pushLines(): Record<string, string> {
  return {
    assigned: tr("{from} assigned you “{card}”"),
    mention: tr("{from} mentioned you on “{card}”"),
    comment: tr("{from} commented on “{card}”"),
    done: tr("{from} completed “{card}”"),
    moved: tr("{from} moved “{card}”"),
    due: tr("{from} changed the due date of “{card}”"),
    "chat-mention": tr("{from} mentioned you in the chat of “{board}”"),
    "chat-reply": tr("{from} replied to you in the chat of “{board}”"),
    request: tr("New request from {from}: “{card}”"),
    report: tr("{from} sent a report"),
    invite: tr("{from} invited you to “{title}”"),
    team: tr("{from} added you to the team “{team}”"),
    teamBoard: tr("{from} shared “{board}” with your team “{team}”"),
    chat: tr("{author} in the chat of “{board}”"),
    test: tr("Notifications work here, even while Zomello is closed."),
    news: tr("New in Zomello"),
    aCard: tr("a card"),
    aBoard: tr("a board"),
    untitled: tr("Untitled"),
    someone: tr("@someone"),
    privateCard: tr("#Private card"),
    privateBoard: tr("#Private board"),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait for a value (a phone's token arrives a moment after it's asked for). */
async function poll<T>(get: () => T | null | undefined | Promise<T | null | undefined>, ms = 10_000): Promise<T | null> {
  for (let waited = 0; waited < ms; waited += 250) {
    const v = await get();
    if (v !== null && v !== undefined) return v;
    await sleep(250);
  }
  return null;
}

/** Where to send this device's notifications, or null when it can't get any. */
async function address(way: PushWay, s: Saved): Promise<{ kind: string; token: string; secret: unknown } | null> {
  if (way === "web") {
    const reg = await Promise.race([navigator.serviceWorker.ready, sleep(8000).then(() => null)]);
    if (!reg) return null;
    const { browserKey } = await api<{ browserKey: string | null }>("/api/me/push");
    if (!browserKey) return null;
    const key = fromB64url(browserKey);
    let sub = await reg.pushManager.getSubscription();
    // One made with another server key (say, the server was moved) can't be used.
    const had = sub?.options.applicationServerKey;
    if (sub && (!had || b64(new Uint8Array(had)) !== b64(key))) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const j = sub.toJSON();
    return j.endpoint ? { kind: "web", token: j.endpoint, secret: j.keys } : null;
  }
  if (way === "android") {
    const a = android()!;
    a.pushStart?.();
    // "" while it waits, "none" when this build has no Firebase (then it never will).
    const token = await poll(() => a.pushToken?.() || null);
    if (!token || token === "none") return null;
    a.pushKey?.(s.id, s.key);
    return { kind: "fcm", token, secret: s.key };
  }
  await invoke("push_register");
  const t = await poll(() => invoke<{ token: string; sandbox: boolean } | null>("push_token"));
  if (!t?.token) return null;
  await invoke("push_set_key", { device: s.id, key: s.key });
  return { kind: t.sandbox ? "apns-dev" : "apns", token: t.token, secret: s.key };
}

/** Sign this device up for notifications while Zomello is closed. Browsers ask for permission: call it from a click. */
export async function turnOnPush(): Promise<{ ok: true } | { ok: false; why: string }> {
  const way = pushWay();
  if (!way) return { ok: false, why: noPushReason() };
  if (way === "web") {
    if (Notification.permission === "default") await Notification.requestPermission();
    if (Notification.permission !== "granted") return { ok: false, why: blockedHelp() };
  }
  const s = saved() ?? newSaved();
  try {
    const a = await address(way, s);
    if (!a) return { ok: false, why: way === "web" ? tr("This browser didn't give Zomello a way to send notifications.") : tr("This version of the app can't get notifications while it's closed.") };
    await api("/api/me/push", { method: "POST", json: { id: s.id, ...a, tz: -new Date().getTimezoneOffset(), lines: pushLines() } });
    save({ ...s, on: true });
    return { ok: true };
  } catch (e) {
    return { ok: false, why: e instanceof Error ? e.message : String(e) };
  }
}

/** No more notifications on this device while Zomello is closed. */
export async function turnOffPush() {
  const s = saved();
  if (s) save({ ...s, on: false });
  await api("/api/me/push", { method: "DELETE" }).catch(() => {});
  if (pushWay() === "web") {
    const reg = await navigator.serviceWorker.getRegistration();
    await (await reg?.pushManager.getSubscription())?.unsubscribe().catch(() => {});
  }
}

/** What to do when the browser blocks notifications from Zomello. */
export function blockedHelp(): string {
  return tr("Your browser blocks notifications from this site. Allow them in the site's settings (the icon left of the address), then try again.");
}

const ASKED = "zomello-notify-offered";

/** Browsers: offer notifications once, a little after Zomello opens (asking needs a click: the toast's button). */
function offer(way: PushWay | null): () => void {
  if (typeof Notification === "undefined" || Notification.permission !== "default" || localStorage.getItem(ASKED) || pushChosen() === false) return () => {};
  const timer = setTimeout(async () => {
    const { useStore } = await import("./store");
    const st = useStore.getState();
    if (!st.data.settings.reminders.enabled || Notification.permission !== "default") return;
    localStorage.setItem(ASKED, "1");
    const run = async () => {
      if (way) {
        const r = await turnOnPush();
        if (!r.ok) st.toast(r.why);
      } else if ((await askToNotify()) === "denied") st.toast(blockedHelp());
    };
    st.toast(way ? tr("Get notifications from Zomello, even while it's closed?") : tr("Show notifications from Zomello while it's open in the background?"), {
      key: "notify-offer",
      action: { label: tr("Turn on"), run: () => void run() },
    });
  }, 20_000);
  return () => clearTimeout(timer);
}

/** A notification for this device right away, from the server. */
export const testPush = () => api("/api/me/push/test", { method: "POST", json: {} });

/** Open what a tapped notification was about: "inbox:<id>" or "chat:<board>". */
export async function openPushLink(link: string) {
  const { useSocial, openChat, openInboxItem } = await import("./social");
  if (link.startsWith("chat:")) return openChat(link.slice(5));
  if (link.startsWith("inbox:")) {
    const id = Number(link.slice(6));
    await useSocial.getState().refresh();
    const item = useSocial.getState().inbox.find((i) => i.id === id);
    if (item) openInboxItem(item);
    else useSocial.setState({ inboxOpen: true });
  }
}

/**
 * When signed in to a server: sign up again (the address, wording or time zone may have changed), and open
 * what tapped notifications are about. Phones sign up by themselves the first time; browsers wait for a click.
 */
export function startPush(): () => void {
  const way = pushWay();
  const offs: (() => void)[] = [];
  if (!hasAppBridge()) offs.push(offer(way));
  if (!way) return () => offs.forEach((f) => f());
  const chosen = pushChosen();
  if (way !== "web") {
    if (chosen !== false) void turnOnPush();
  } else if (chosen || (chosen === null && Notification.permission === "granted")) {
    // Never ask a browser without a click: if permission was taken back, it's off until turned on again.
    if (Notification.permission === "granted") void turnOnPush();
    else save({ ...saved()!, on: false });
  }

  if (way === "web") {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === "zomello-open" && typeof e.data.link === "string") void openPushLink(e.data.link);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    offs.push(() => navigator.serviceWorker.removeEventListener("message", onMessage));
    // A notification tapped while no Zomello tab was open.
    const url = new URL(location.href);
    const link = url.searchParams.get("open");
    if (link) {
      url.searchParams.delete("open");
      history.replaceState(history.state, "", url.toString());
      void openPushLink(link);
    }
  } else {
    const take = () => {
      if (way === "android") {
        const link = android()?.takePushLink?.();
        if (link) void openPushLink(link);
      } else
        void invoke<string | null>("push_take_link")
          .then((link) => (link ? openPushLink(link) : undefined))
          .catch(() => {});
    };
    take();
    const onShow = () => document.visibilityState === "visible" && take();
    window.addEventListener("zomello-push-open", take);
    document.addEventListener("visibilitychange", onShow);
    offs.push(() => window.removeEventListener("zomello-push-open", take), () => document.removeEventListener("visibilitychange", onShow));
  }
  return () => offs.forEach((f) => f());
}
