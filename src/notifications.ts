import { useStore } from "./store";
import { notify } from "./storage";
import type { ChatNotify, ID, NotifyHow, NotifyKind, NotifyLevel, Settings } from "./types";
import { tr } from "./i18n";

/**
 * Settings > Notifications: what tells you about what.
 *  - Basic: one choice (`level`) for everything.
 *  - Advanced: a choice for each kind (Notify, Inbox only, Off), quiet hours.
 *  - Any mode: each board's chat can have its own choice (the bell in the chat).
 * "Notify" is a notification from the system when Zomello isn't in front, and a note inside Zomello when it is.
 * "Off" keeps a kind out of the inbox too: the server checks it (social.rs `turned_off`).
 */
type S = Pick<Settings, "notify">;

const P: NotifyHow = "pop";
const Q: NotifyHow = "quiet";
/** What each Basic choice means. */
export const LEVELS: Record<NotifyLevel, Record<NotifyKind, NotifyHow>> = {
  all: { reminder: P, assigned: P, mention: P, comment: P, changes: P, request: P, chatMention: P, chat: P, people: P, focus: P, updates: P },
  mine: { reminder: P, assigned: P, mention: P, comment: P, changes: Q, request: P, chatMention: P, chat: Q, people: P, focus: P, updates: P },
  reminders: { reminder: P, assigned: Q, mention: Q, comment: Q, changes: Q, request: Q, chatMention: Q, chat: Q, people: Q, focus: P, updates: P },
};

export const notifyLevel = (s: S): NotifyLevel => s.notify?.level ?? "mine";
export const isAdvanced = (s: S) => s.notify?.mode === "advanced";

/** How a kind reaches you. */
export function howNotified(s: S, kind: NotifyKind): NotifyHow {
  const base = LEVELS[notifyLevel(s)][kind];
  return isAdvanced(s) ? (s.notify?.kinds?.[kind] ?? base) : base;
}

/** What a board's chat tells you: its own choice, or what the kinds say. */
export function chatNotify(s: S, boardId: ID): ChatNotify {
  const own = s.notify?.chats?.[boardId];
  if (own) return own;
  return chatDefault(s);
}
/** What a chat with no choice of its own tells you. */
export function chatDefault(s: S): ChatNotify {
  if (howNotified(s, "chat") === "pop") return "all";
  return howNotified(s, "chatMention") === "pop" ? "mentions" : "none";
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Inside the quiet hours (Advanced)? From 22:00 to 07:00 goes over midnight; the same time twice is never quiet. */
export function inQuietHours(s: S, now = new Date()): boolean {
  const q = isAdvanced(s) ? s.notify?.quiet : undefined;
  if (!q?.on || !q.from || !q.to || q.from === q.to) return false;
  const t = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return q.from < q.to ? t >= q.from && t < q.to : t >= q.from || t < q.to;
}

/** The inbox kinds behind each choice (the same groups as `notify_group` in social.rs). */
export function inboxKind(kind: string): NotifyKind | null {
  switch (kind) {
    case "assigned":
    case "mention":
    case "comment":
    case "request":
      return kind;
    case "done":
    case "moved":
    case "due":
      return "changes";
    case "chat-mention":
    case "chat-reply":
      return "chatMention";
    case "invite":
    case "team":
    case "teamBoard":
      return "people";
    default:
      return null; // reports: always
  }
}

/** Zomello is on screen and being used, so a note inside it is enough. */
export const inFront = () => typeof document !== "undefined" && document.visibilityState === "visible" && document.hasFocus();

const recent = new Map<string, number>();
/** True the first time something is told in a minute (a chat message that also mentions you is told once). */
export function firstTime(key: string, now = Date.now()): boolean {
  for (const [k, t] of recent) if (now - t > 60_000) recent.delete(k);
  if (recent.has(key)) return false;
  recent.set(key, now);
  return true;
}

/**
 * Tell the person about something that pops: a note inside Zomello when it's in front, otherwise a notification from
 * the system (not with notifications off, and not in quiet hours: it waits in the inbox or the chat).
 */
export function tell(o: { title: string; body?: string; open?: () => void }) {
  const st = useStore.getState();
  if (inFront()) {
    st.toast(o.title, { key: "inbox", action: o.open ? { label: tr("Open"), run: o.open } : undefined });
    return;
  }
  const s = st.data.settings;
  if (!s.reminders.enabled || inQuietHours(s)) return;
  void notify(o.title, o.body ?? "", o.open);
}

/** For Zomello's own notifications (focus, updates): may this kind pop up now? */
export const mayPop = (s: Pick<Settings, "notify" | "reminders">, kind: NotifyKind) => s.reminders.enabled && howNotified(s, kind) === "pop" && !inQuietHours(s);
