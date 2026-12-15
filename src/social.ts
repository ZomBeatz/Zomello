import { create } from "zustand";
import { api, isServer, me } from "./server";
import { useStore } from "./store";
import { refText } from "./refs";
import type { Comment, ID, List } from "./types";
import { uid } from "./utils";
import { tr } from "./i18n";
import { featureOn } from "./features";
import { chatNotify, firstTime, howNotified, inboxKind, inFront, tell } from "./notifications";

/** The people side of a Zomello Server: inbox, board chats, following, blocking and the house rules. */

export interface InboxItem {
  id: number;
  kind: "assigned" | "mention" | "comment" | "done" | "moved" | "due" | "chat-mention" | "chat-reply" | "request" | "report" | "invite" | "team" | "teamBoard";
  boardId: ID | null;
  cardId: ID | null;
  from: string;
  text: string;
  createdAt: number;
  seen: boolean;
}

export interface Message {
  id: number;
  boardId: ID;
  userId: ID;
  author: string;
  text: string;
  files: { url: string; name: string }[];
  replyTo: number | null;
  createdAt: number;
  edited: boolean;
  reactions: { emoji: string; users: ID[] }[];
}

export interface Chat {
  messages: Message[];
  more: boolean;
  /** Where the "New" line goes. */
  lastRead: number;
}

interface Social {
  inbox: InboxItem[];
  /** Unread messages per board with a chat you can read. */
  unread: Record<ID, number>;
  blocked: ID[];
  watching: ID[];
  /** null until the server answered. */
  agreed: boolean | null;
  houseRules: string;
  ownRules: boolean;
  reports: number;
  chats: Record<ID, Chat>;
  chatOpen: boolean;
  inboxOpen: boolean;
  /** Put into the chat box (Discuss in chat, a card dropped on the chat). */
  insert: { label: string; token: string } | null;
  refresh(): Promise<void>;
  loadChat(boardId: ID, older?: boolean): Promise<void>;
  /** `new`: a message just sent (not an edit or a reaction). */
  onChat(e: { boardId: ID; message?: Message; deleted?: number; new?: boolean }): void;
  markRead(boardId: ID): void;
}

let primed = false;

export const useSocial = create<Social>((set, get) => ({
  inbox: [],
  unread: {},
  blocked: [],
  watching: [],
  agreed: null,
  houseRules: "",
  ownRules: false,
  reports: 0,
  chats: {},
  chatOpen: false,
  inboxOpen: false,
  insert: null,

  async refresh() {
    if (!isServer) return;
    try {
      const s = await api<Omit<Social, "chats" | "unread"> & { chats: Record<ID, number> }>("/api/social");
      const known = new Set(get().inbox.map((i) => i.id));
      const fresh = s.inbox.filter((i) => !i.seen && !known.has(i.id));
      set({ inbox: s.inbox, unread: s.chats, blocked: s.blocked, watching: s.watching, agreed: s.agreed, houseRules: s.houseRules, ownRules: s.ownRules, reports: s.reports });
      if (primed && fresh.length) announce(fresh);
      primed = true;
    } catch {
      /* offline: the next update tries again */
    }
  },

  async loadChat(boardId, older) {
    const had = get().chats[boardId];
    const before = older ? had?.messages[0]?.id : undefined;
    const c = await api<Chat>(`/api/boards/${boardId}/chat${before ? `?before=${before}` : ""}`);
    set((s) => ({
      chats: { ...s.chats, [boardId]: before && had ? { ...had, more: c.more, messages: [...c.messages, ...(s.chats[boardId]?.messages ?? [])] } : c },
    }));
  },

  onChat({ boardId, message, deleted, new: isNew }) {
    const chat = get().chats[boardId];
    if (chat) {
      let messages = chat.messages;
      if (deleted) messages = messages.filter((m) => m.id !== deleted);
      else if (message && messages.some((m) => m.id === message.id)) messages = messages.map((m) => (m.id === message.id ? message : m));
      else if (message && message.id > (messages.at(-1)?.id ?? 0)) messages = [...messages, message];
      set((s) => ({ chats: { ...s.chats, [boardId]: { ...chat, messages } } }));
    }
    if (isNew && message) announceMessage(boardId, message);
    void get().refresh();
  },

  markRead(boardId) {
    // A mention you're looking at in the chat doesn't need to wait in the inbox too.
    for (const i of get().inbox) if (!i.seen && i.boardId === boardId && (i.kind === "chat-mention" || i.kind === "chat-reply")) markSeen(i.id);
    if (!get().unread[boardId]) return;
    set((s) => ({ unread: { ...s.unread, [boardId]: 0 } }));
    void api(`/api/boards/${boardId}/chat/read`, { method: "POST" }).catch(() => {});
  },
}));

const post = (path: string, json: unknown = {}) => api(path, { method: "POST", json });

/** Reading this board's chat right now (so there's nothing to tell). */
function lookingAtChat(boardId: ID | null): boolean {
  const { route } = useStore.getState();
  return !!boardId && inFront() && useSocial.getState().chatOpen && route.page === "board" && route.boardId === boardId;
}

/** New things in the inbox, told the way Settings > Notifications says (reports always). */
function announce(fresh: InboxItem[]) {
  const s = useStore.getState().data.settings;
  const told = fresh.filter((i) => {
    const kind = inboxKind(i.kind);
    if (!kind) return true;
    if (kind !== "chatMention") return howNotified(s, kind) === "pop";
    // A mention or reply in a chat follows that chat's choice; told once if the message itself was told.
    if (!featureOn(s, "chat") || lookingAtChat(i.boardId) || (i.boardId && chatNotify(s, i.boardId) === "none")) return false;
    return firstTime(`chat:${i.boardId}:${i.text.slice(0, 80)}`);
  });
  if (!told.length) return;
  const first = told[0];
  const line = inboxLine(first);
  tell({
    title: told.length > 1 ? tr("{line} (and {more} more)", { line, more: told.length - 1 }) : line,
    body: inboxPreview(first),
    open: () => openInboxItem(first),
  });
}

/** A new chat message, told when its chat tells every message and you aren't reading it. */
function announceMessage(boardId: ID, m: Message) {
  const st = useStore.getState();
  const s = st.data.settings;
  if (isMine(m.userId) || useSocial.getState().blocked.includes(m.userId) || !featureOn(s, "chat")) return;
  if (chatNotify(s, boardId) !== "all" || lookingAtChat(boardId)) return;
  if (!firstTime(`chat:${boardId}:${m.text.slice(0, 80)}`)) return;
  const board = st.data.boards[boardId]?.title ?? tr("a board");
  tell({
    title: tr("{author} in the chat of “{board}”", { author: m.author, board }),
    body: refText(m.text).replace(/\s+/g, " ").slice(0, 140) || m.files.map((f) => f.name).join(", "),
    open: () => openChat(boardId),
  });
}

/** A board, with its chat open. */
export function openChat(boardId: ID) {
  const st = useStore.getState();
  if (!st.data.boards[boardId]) return;
  st.navigate({ page: "board", boardId });
  useSocial.setState({ chatOpen: true });
}

export const chatApi = {
  send: (boardId: ID, m: { text: string; files?: { url: string; name: string }[]; replyTo?: number }) => api<Message>(`/api/boards/${boardId}/chat`, { method: "POST", json: m }),
  edit: (id: number, text: string) => api(`/api/chat/${id}`, { method: "PATCH", json: { text } }),
  remove: (id: number) => api(`/api/chat/${id}`, { method: "DELETE" }),
  react: (id: number, emoji: string) => post(`/api/chat/${id}/react`, { emoji }),
};

/** Say what went wrong instead of failing quietly. */
export const tryIt = (p: Promise<unknown>) => p.then(() => true, (e) => (useStore.getState().toast(e instanceof Error ? e.message : String(e)), false));

export async function toggleWatch(cardId: ID) {
  if (await tryIt(post(`/api/cards/${cardId}/watch`))) await useSocial.getState().refresh();
}

export async function toggleBlock(userId: ID) {
  if (await tryIt(post(`/api/users/${userId}/block`))) await useSocial.getState().refresh();
}

export const sendReport = (r: { kind: "message" | "comment" | "user"; id: string; cardId?: ID; reason: string }) => post("/api/report", r);

export async function agreeToRules() {
  if (await tryIt(post("/api/me/agree"))) useSocial.setState({ agreed: true });
}

export function markSeen(id?: number) {
  useSocial.setState((s) => ({ inbox: s.inbox.map((i) => (id === undefined || i.id === id ? { ...i, seen: true } : i)) }));
  void post("/api/inbox/seen", { id }).catch(() => {});
}

// Opening a card, from anywhere (the board, search, My Tasks, a link), reads what the inbox said about it.
useStore.subscribe((s, prev) => {
  const id = s.openCardId;
  if (!id || id === prev.openCardId) return;
  for (const i of useSocial.getState().inbox) if (!i.seen && i.cardId === id) markSeen(i.id);
});

/** One line for the inbox, e.g. "Sam mentioned you on “Buy paint”". */
export function inboxLine(i: InboxItem): string {
  const { data } = useStore.getState();
  const p = { from: i.from, card: (i.cardId && data.cards[i.cardId]?.title) || tr("a card"), board: (i.boardId && data.boards[i.boardId]?.title) || tr("a board") };
  switch (i.kind) {
    case "assigned":
      return tr("{from} assigned you “{card}”", p);
    case "mention":
      return tr("{from} mentioned you on “{card}”", p);
    case "comment":
      return tr("{from} commented on “{card}”", p);
    case "done":
      return tr("{from} completed “{card}”", p);
    case "moved":
      return tr("{from} moved “{card}”", p);
    case "due":
      return tr("{from} changed the due date of “{card}”", p);
    case "chat-mention":
      return tr("{from} mentioned you in the chat of “{board}”", p);
    case "chat-reply":
      return tr("{from} replied to you in the chat of “{board}”", p);
    case "request":
      return tr("New request from {from}: “{card}”", p);
    case "report":
      return tr("{from} sent a report", p);
    case "invite":
      return tr("{from} invited you to “{title}”", { from: i.from, title: i.text });
    case "team":
      return tr("{from} added you to the team “{team}”", { from: i.from, team: i.text });
    case "teamBoard":
      return tr("{from} shared “{board}” with your team “{team}”", { ...p, team: i.text });
  }
}
/** The words under the line (an invitation or a team says it all in the line). */
export const inboxPreview = (i: InboxItem) => (["invite", "team", "teamBoard"].includes(i.kind) ? "" : refText(i.text).replace(/\s+/g, " ").slice(0, 140));

export function openInboxItem(i: InboxItem) {
  markSeen(i.id);
  useSocial.setState({ inboxOpen: false });
  const st = useStore.getState();
  if (i.kind === "report") return st.navigate({ page: "admin" });
  // Invitations wait on Home too; teams are in Settings.
  if (i.kind === "invite") return st.navigate({ page: "home" });
  if (i.kind === "team") return openTeams();
  if (i.kind === "teamBoard") return i.boardId && st.data.boards[i.boardId] && st.navigate({ page: "board", boardId: i.boardId });
  if (i.boardId && st.data.boards[i.boardId]) st.navigate({ page: "board", boardId: i.boardId });
  if (i.cardId) st.openCard(i.cardId);
  else useSocial.setState({ chatOpen: true });
}

/** Settings, at Notifications. */
export function openNotificationSettings() {
  useStore.getState().navigate({ page: "settings" });
  setTimeout(() => document.getElementById("set-reminders")?.scrollIntoView({ block: "start" }), 50);
}

/** Settings, at Your account (Zomello Server). */
export function openAccount() {
  useStore.getState().navigate({ page: "settings" });
  setTimeout(() => document.getElementById("set-account")?.scrollIntoView({ block: "start" }), 50);
}

/** Settings, at Teams. */
export function openTeams() {
  useStore.getState().navigate({ page: "settings" });
  setTimeout(() => document.getElementById("set-teams")?.scrollIntoView({ block: "start" }), 50);
}

/** Open a board's chat with a card ready to talk about. */
export function discuss(cardId: ID) {
  const st = useStore.getState();
  const card = st.data.cards[cardId];
  if (!card) return;
  st.openCard(null);
  st.navigate({ page: "board", boardId: card.boardId });
  useSocial.setState({ chatOpen: true, insert: { label: `#${card.title}`, token: `#[card:${cardId}]` } });
}

/** A comment by whoever is using this device: your account on a server, else Settings > People. */
export const newComment = (text: string): Comment => ({
  id: uid(),
  text,
  createdAt: Date.now(),
  author: useStore.getState().data.settings.me || undefined,
  ...(isServer && me ? { authorId: me.id, author: me.displayName } : {}),
});

/** Whether you may move cards into this bucket (its owner can keep it for some people). */
export function mayMoveInto(list?: List): boolean {
  if (!isServer || !list?.approvers?.length || !me) return true;
  return list.approvers.includes(me.id) || useStore.getState().data.boards[list.boardId]?.ownerId === me.id;
}

export const isMine = (userId?: ID) => !!userId && userId === me?.id;
