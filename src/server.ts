import type { AppData, Board, BoardRole, Card, ID, List, MemberRole, ShareLevel } from "./types";
import { tr } from "./i18n";
import { shrinkPhoto } from "./photos";

/**
 * Talking to a Zomello Server (several people, accounts, shared boards). The server marks its page
 * with `__ZOMELLO_SERVER__`. Instead of saving one big file, the app sends what changed (boards,
 * buckets, cards, and your own settings) and merges other people's changes as they happen.
 */
export const isServer = typeof window !== "undefined" && "__ZOMELLO_SERVER__" in window;

/** Identifies this tab, so its own changes don't come back to it. */
export const clientId = Math.random().toString(36).slice(2, 10);

export interface SessionUser {
  id: ID;
  username: string;
  displayName: string;
  isAdmin: boolean;
}

/** Your private calendar link (feed.rs): whether you have one, make a new one, or turn it off. */
export const calendarLink = {
  status: () => api<{ on: boolean; created: number | null }>("/api/me/calendar-link"),
  create: () => api<{ path: string }>("/api/me/calendar-link", { method: "POST", json: {} }),
  remove: () => api("/api/me/calendar-link", { method: "DELETE" }),
};

/** Who's signed in (set by the sign-in gate). */
export let me: SessionUser | null = null;
export const setMe = (u: SessionUser | null) => void (me = u);

export const SIGNED_OUT_EVENT = "zomello:signed-out";

export async function api<T = unknown>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: { ...(init?.json !== undefined ? { "Content-Type": "application/json" } : {}), ...init?.headers },
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  if (res.status === 401 && !path.startsWith("/api/login") && path !== "/api/join" && !path.startsWith("/api/me/password") && !path.startsWith("/api/account-link")) {
    window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
  }
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* plain text */
  }
  if (!res.ok) throw Object.assign(new Error((body as { error?: string })?.error ?? (text || `${res.status}`)), { body });
  return body as T;
}

// ---- Accounts ----

export const getSession = () =>
  api<{ user: SessionUser | null; setupNeeded: boolean; setupCode?: boolean; selfCert?: boolean; version: string; shrinkPhotos?: boolean }>("/api/session").then((s) => {
    serverShrinks = s.shrinkPhotos !== false;
    return s;
  });
/** The first (admin) account. A new server asks for the setup code it printed when it started. */
export const setup = (username: string, displayName: string, password: string, code = "") =>
  api("/api/setup", { method: "POST", json: { username, displayName, password, code } });
export const join = (token: string, username: string, displayName: string, password: string) =>
  api("/api/join", { method: "POST", json: { token, username, displayName, password } });
export const login = (username: string, password: string, code?: string) => api("/api/login", { method: "POST", json: { username, password, code } });
/** The sign-in answer asks for a code from the authenticator app (two-step sign-in is on). */
export const needsCode = (e: unknown) => !!(e as { body?: { needCode?: boolean } })?.body?.needCode;
/** Two-step sign-in (codes from an authenticator app) for your own account. */
export const twoStep = {
  status: () => api<{ on: boolean; backupLeft: number }>("/api/me/2fa"),
  start: (password: string) => api<{ secret: string; uri: string }>("/api/me/2fa/start", { method: "POST", json: { password } }),
  confirm: (code: string) => api<{ backupCodes: string[] }>("/api/me/2fa/confirm", { method: "POST", json: { code } }),
  newBackup: (password: string, code: string) => api<{ backupCodes: string[] }>("/api/me/2fa/backup", { method: "POST", json: { password, code } }),
  turnOff: (password: string, code: string) => api("/api/me/2fa", { method: "DELETE", json: { password, code } }),
};
export const logout = () => api("/api/logout", { method: "POST" });
export const changePassword = (current: string, next: string) => api("/api/me/password", { method: "POST", json: { current, next } });
/** Change your profile: only what's given changes ("" takes a picture or color away). */
export const updateProfile = (patch: { displayName?: string; color?: string; about?: string; avatar?: string }) =>
  api<{ avatar: string | null; color: string | null; about: string }>("/api/me/profile", { method: "POST", json: patch });
/** Someone's name, picture, color or line changed. */
export const PEOPLE_EVENT = "zomello:people";

/** A sign-in link an admin sent: who it's for, and picking your password with it (which signs you in). */
export const accountLink = {
  info: (token: string) => api<{ displayName: string; username: string; new: boolean }>(`/api/account-link/${encodeURIComponent(token)}`),
  use: (token: string, password: string) => api(`/api/account-link/${encodeURIComponent(token)}`, { method: "POST", json: { password } }),
};

/** Access keys: what a key may do on one board ("*": every board you're on). */
export interface KeyGrant {
  board: string;
  /** null: every bucket. */
  buckets: string[] | null;
  permissions: string[];
}
export interface AccessKey {
  id: string;
  owner: string | null;
  ownerId: string;
  name: string;
  /** Last 4 characters of the key, to tell keys apart. */
  hint: string;
  grants: KeyGrant[];
  origins: string[];
  created: number;
  expires: number | null;
  lastUsed: number | null;
  disabled: boolean;
}
export interface KeyLogLine {
  at: number;
  method: string;
  path: string;
  status: number;
  origin: string | null;
}
export type KeyPolicy = "off" | "admins" | "everyone";
export const accessKeys = {
  list: (all = false) => api<{ policy: KeyPolicy; canMake: boolean; keys: AccessKey[]; permissions: string[] }>(`/api/keys${all ? "?all=1" : ""}`),
  create: (k: { name: string; password: string; grants: KeyGrant[]; origins: string[]; expiresDays: number }) =>
    api<{ secret: string; key: AccessKey }>("/api/keys", { method: "POST", json: k }),
  update: (id: string, patch: Partial<{ name: string; password: string; grants: KeyGrant[]; origins: string[]; expiresDays: number; disabled: boolean }>) =>
    api<AccessKey>(`/api/keys/${id}`, { method: "PATCH", json: patch }),
  remove: (id: string) => api(`/api/keys/${id}`, { method: "DELETE" }),
  log: (id: string) => api<KeyLogLine[]>(`/api/keys/${id}/log`),
  setPolicy: (policy: KeyPolicy) => api(`/api/admin/api-keys`, { method: "POST", json: { policy } }),
};

/** The devices you're signed in on. */
export interface Session {
  id: string;
  created: number;
  lastSeen: number;
  agent: string | null;
  current: boolean;
}
export const sessions = {
  list: () => api<Session[]>("/api/me/sessions"),
  signOutOthers: () => api<{ signedOut: number }>("/api/me/sessions/others", { method: "POST", json: {} }),
  signOut: (id: string) => api(`/api/me/sessions/${id}`, { method: "DELETE" }),
};

export interface DirectoryUser {
  id: ID;
  username: string;
  displayName: string;
}
export const directory = () => api<DirectoryUser[]>("/api/users");

// ---- Sharing ----

export interface Member {
  userId: ID;
  displayName: string;
  username: string;
  role: MemberRole;
  /** The team they're on the board through (not there: they were added themselves). */
  team?: ID;
}
/** A team a board is shared with. */
export interface BoardTeam {
  id: ID;
  name: string;
  role: MemberRole;
  people: number;
}
export interface Invite {
  id: ID;
  boardId: ID;
  boardTitle: string;
  from: string;
  created: number;
}
export const sharing = (boardId: ID) =>
  api<{
    ownerId: ID;
    members: Member[];
    pending: { id: ID; userId: ID; displayName: string; username: string; role?: MemberRole }[];
    teams: BoardTeam[];
    /** Open to everyone on the server, with this role. */
    open: MemberRole | null;
    /** The token of the board's read-only public link (/p/<token>), if it has one. */
    public?: string | null;
  }>(`/api/boards/${boardId}/sharing`);

/** A board's read-only link for anyone, no account (the owner turns it on or off). */
export const publicLink = {
  set: (boardId: ID, on: boolean) => api<{ public: string | null }>(`/api/boards/${boardId}/public`, { method: "POST", json: { on } }),
  url: (token: string) => `${location.origin}/p/${token}`,
};
export const invite = (boardId: ID, username: string, role: MemberRole = "member") => api(`/api/boards/${boardId}/invite`, { method: "POST", json: { username, role } });
export const setMemberRole = (boardId: ID, userId: ID, role: MemberRole) => api(`/api/boards/${boardId}/members/${userId}`, { method: "POST", json: { role } });
/** What you may do on a shared server board (undefined when it isn't a server board). "custom": a role. */
export function myLevel(board: Board): ShareLevel | undefined {
  if (board.mine) return board.mine.level;
  const role = board.members?.find((m) => m.userId === me?.id)?.role;
  return role === "check" || role === "view" ? role : role ? "edit" : undefined;
}
/** The owner turns chat on or off, and picks the permission style and roles. */
export const setBoardOptions = (boardId: ID, json: { chat?: boolean; style?: "simple" | "roles"; roles?: BoardRole[] }) => api(`/api/boards/${boardId}/options`, { method: "POST", json });
export type FormQuestionType = "short" | "long" | "choice" | "checks" | "date" | "email" | "number";
export interface FormQuestion {
  id: string;
  label: string;
  type: FormQuestionType;
  required: boolean;
  /** Choices, for "choice" and "checks". */
  options: string[];
  /** The board's custom field this answer fills in. */
  field: ID | null;
}
/** A board's request form (see server/src/forms.rs). */
export interface BoardForm {
  listId: ID;
  title: string;
  intro: string;
  path: string;
  /** The page's own words (labels, button, thank-you text…), in the owner's language. */
  labels: Record<string, string>;
  /** Ask for the person's name. */
  name: "required" | "optional" | "off";
  /** A box for details. */
  details: boolean;
  questions: FormQuestion[];
  /** What every new card gets. */
  defaults: { labelIds: ID[]; priority: string | null; assignees: string[]; dueDays: number | null };
  look: { color: string | null; logo: string | null };
  /** People can attach files. */
  files: boolean;
  maxFiles: number;
  fileMb: number;
}
export const boardForm = {
  get: (boardId: ID) => api<BoardForm | null>(`/api/boards/${boardId}/form`),
  set: (boardId: ID, json: object) => api<BoardForm>(`/api/boards/${boardId}/form`, { method: "POST", json }),
  remove: (boardId: ID) => api(`/api/boards/${boardId}/form`, { method: "DELETE" }),
};
export const cancelInvite = (id: ID) => api(`/api/invites/${id}`, { method: "DELETE" });
export const removeMember = (boardId: ID, userId: ID) => api(`/api/boards/${boardId}/members/${userId}`, { method: "DELETE" });
export const leaveBoard = (boardId: ID) => api(`/api/boards/${boardId}/leave`, { method: "POST" });
export const transferBoard = (boardId: ID, userId: ID) => api(`/api/boards/${boardId}/transfer`, { method: "POST", json: { userId } });
export const myInvites = () => api<Invite[]>("/api/invites");
export const answerInvite = (id: ID, answer: "accept" | "decline") => api(`/api/invites/${id}/${answer}`, { method: "POST" });

/** Teams: share a board with a whole team. Joining a team gives you its boards; leaving takes them away. */
export interface Team {
  id: ID;
  name: string;
  people: { userId: ID; displayName: string; username: string; manager: boolean }[];
  /** The boards it's on that you can see. */
  boards: { boardId: ID; title: string; role: MemberRole }[];
  /** You're in it. */
  mine: boolean;
  /** You may change it (a manager, or an admin). */
  manage: boolean;
}
export const TEAMS_EVENT = "zomello:teams";
export const teams = {
  list: () => api<Team[]>("/api/teams"),
  create: (name: string) => api<Team>("/api/teams", { method: "POST", json: { name } }),
  rename: (id: ID, name: string) => api<Team>(`/api/teams/${id}`, { method: "PATCH", json: { name } }),
  remove: (id: ID) => api(`/api/teams/${id}`, { method: "DELETE" }),
  addPerson: (id: ID, username: string) => api<Team>(`/api/teams/${id}/people`, { method: "POST", json: { username } }),
  /** Take someone off, or leave (yourself). The last one out deletes the team (null). */
  removePerson: (id: ID, userId: ID) => api<Team | null>(`/api/teams/${id}/people/${userId}`, { method: "DELETE" }),
  setManager: (id: ID, userId: ID, manager: boolean) => api<Team>(`/api/teams/${id}/people/${userId}`, { method: "POST", json: { manager } }),
  share: (boardId: ID, teamId: ID, role: MemberRole) => api<BoardTeam[]>(`/api/boards/${boardId}/teams`, { method: "POST", json: { teamId, role } }),
  unshare: (boardId: ID, teamId: ID) => api<BoardTeam[]>(`/api/boards/${boardId}/teams/${teamId}`, { method: "DELETE" }),
};

/** A board everyone on the server can join. */
export interface OpenBoard {
  id: ID;
  title: string;
  color: string;
  icon?: string;
  description: string;
  owner: string;
  people: number;
  role: MemberRole;
  /** The name of the board's own role, when it's one. */
  roleName: string | null;
  joined: boolean;
}
export const OPEN_BOARDS_EVENT = "zomello:open-boards";
export const openBoards = {
  list: () => api<OpenBoard[]>("/api/open-boards"),
  /** Open the board to everyone with this role, or stop (null; people already on it stay). */
  set: (boardId: ID, role: MemberRole | null) => api(`/api/boards/${boardId}/open`, { method: "POST", json: { role } }),
  join: (boardId: ID) => api(`/api/boards/${boardId}/join`, { method: "POST", json: {} }),
};

/** Is this board yours (as opposed to shared with you)? Everything is yours outside server mode. */
export const ownsBoard = (b: Board) => !isServer || !b.ownerId || b.ownerId === me?.id;

// ---- Admin ----

export interface AdminUser extends DirectoryUser {
  isAdmin: boolean;
  disabled: boolean;
  created: number;
  lastLogin: number | null;
  boards: number;
  ownedBoards: number;
  /** Added with a sign-in link they haven't used yet. */
  needsPassword?: boolean;
  /** Signs in with a code from an authenticator app too. */
  twoStep?: boolean;
}
/** A sign-in link to send someone: its path on this server, and when it stops working (ms). */
export interface SignInLink {
  path: string;
  until: number;
}
export interface AdminBoard {
  id: ID;
  title: string;
  color: string;
  archived: boolean;
  ownerId: ID;
  members: Member[];
  cards: number;
  updated: number;
}
export const admin = {
  users: () => api<AdminUser[]>("/api/admin/users"),
  /** Without a password, the answer has a sign-in link for them. */
  createUser: (u: { username: string; displayName: string; password?: string; isAdmin: boolean }) =>
    api<{ id: ID; link: SignInLink | null }>("/api/admin/users", { method: "POST", json: u }),
  /** A link they use to pick a (new) password. */
  signInLink: (id: ID) => api<SignInLink>(`/api/admin/users/${id}/link`, { method: "POST", json: {} }),
  updateUser: (id: ID, patch: Partial<{ displayName: string; isAdmin: boolean; disabled: boolean; password: string; twoStep: false }>) =>
    api(`/api/admin/users/${id}`, { method: "PATCH", json: patch }),
  deleteUser: (id: ID) => api<{ boardsMovedToYou: number }>(`/api/admin/users/${id}`, { method: "DELETE" }),
  boards: () => api<AdminBoard[]>("/api/admin/boards"),
  setOwner: (id: ID, ownerId: ID) => api(`/api/admin/boards/${id}`, { method: "PATCH", json: { ownerId } }),
  addMember: (id: ID, userId: ID) => api(`/api/admin/boards/${id}/members`, { method: "POST", json: { userId } }),
  removeMember: (id: ID, userId: ID) => api(`/api/boards/${id}/members/${userId}`, { method: "DELETE" }),
  deleteBoard: (id: ID) => api(`/api/admin/boards/${id}`, { method: "DELETE" }),
  info: () =>
    api<{
      version: string;
      users: number;
      boards: number;
      cards: number;
      sessions: number;
      dataDir: string;
      dbBytes: number;
      attachmentBytes: number;
      backups: { name: string; bytes: number }[];
      publicUrl: string | null;
      selfCert?: boolean;
    }>("/api/admin/info"),
  /** What takes room: files in use by kind, files nothing uses, the database, backups, free disk space. */
  storage: () =>
    api<{
      pictures: number;
      videos: number;
      other: number;
      files: number;
      unused: number;
      unusedBytes: number;
      keepDays: number;
      database: number;
      backups: number;
      backupCount: number;
      free: number | null;
      shrinkPhotos: boolean;
    }>("/api/admin/storage"),
  setStorage: (p: { shrinkPhotos: boolean }) => api("/api/admin/storage", { method: "POST", json: p }),
  /** Phones' notifications through ZomBeatz Media's relay (push.rs). `fixed`: set where the server runs. */
  push: () => api<{ relay: string | null; fixed: boolean; browsers: number; phones: number }>("/api/admin/push"),
  setPush: (p: { relay: boolean }) => api("/api/admin/push", { method: "POST", json: p }),
  /** Remove every file nothing uses now (not ones sent in the last day). */
  cleanStorage: () => api<{ removed: number; freed: number; unused: number; unusedBytes: number }>("/api/admin/storage/clean", { method: "POST", json: {} }),
};

// ---- Data & sync ----

export async function loadData(): Promise<string> {
  const res = await fetch("/api/data", { credentials: "same-origin" });
  if (res.status === 401) window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
  if (!res.ok) throw new Error(tr("Couldn't load your boards ({status})", { status: res.status }));
  return res.text();
}

type Kind = "boards" | "lists" | "cards";
const KINDS: Kind[] = ["boards", "lists", "cards"];
type Entity = Board | List | Card;

export interface Ops {
  upserts: Partial<Record<Kind, Entity[]>>;
  deletes: Partial<Record<Kind, ID[]>>;
}

/** The data as the server last had it (what this tab's changes are measured against). */
let base: AppData | null = null;
export const setBase = (d: AppData) => void (base = d);
export const getBase = () => base;

/** Your own part: settings, per-board view state, templates, saved filters. */
const userDoc = (d: AppData) => ({ settings: d.settings, ui: d.ui, templates: d.templates, boardTemplates: d.boardTemplates, savedFilters: d.savedFilters });

/** What changed since the server last heard from us. Data is immutable, so a changed object is a new object. */
export function diff(prev: AppData, next: AppData) {
  const upserts: Partial<Record<Kind, Entity[]>> = {};
  const deletes: Partial<Record<Kind, ID[]>> = {};
  let any = false;
  for (const k of KINDS) {
    const a = prev[k] as Record<ID, Entity>;
    const b = next[k] as Record<ID, Entity>;
    if (a === b) continue;
    for (const id in b) if (a[id] !== b[id]) ((upserts[k] ??= []).push(b[id]), (any = true));
    for (const id in a) if (!(id in b)) ((deletes[k] ??= []).push(id), (any = true));
  }
  const userChanged =
    prev.settings !== next.settings || prev.ui !== next.ui || prev.templates !== next.templates || prev.boardTemplates !== next.boardTemplates || prev.savedFilters !== next.savedFilters;
  return any || userChanged ? { upserts, deletes, user: userChanged ? userDoc(next) : undefined } : null;
}

export const RELOAD_EVENT = "zomello:reload";

/** Send what changed. Things the server refused (e.g. a board unshared a moment ago) trigger a reload. */
export async function pushChanges(next: AppData): Promise<void> {
  if (!base) return void (base = next);
  const changes = diff(base, next);
  if (!changes) return;
  const res = await api<{ rejected: unknown[] }>("/api/sync", { method: "POST", json: { client: clientId, ...changes } });
  // Other people's changes may have arrived while this was in flight: put ours on top of them.
  base = rebaseSnapshot(base!, changes);
  if (changes.user) base = { ...base, settings: next.settings, ui: next.ui, templates: next.templates, boardTemplates: next.boardTemplates, savedFilters: next.savedFilters };
  if (res.rejected?.length) {
    // On a board where you may only view or check off, say why the change went back.
    const limited = (res.rejected as { reason?: string }[]).some((r) => /only see|only some|can't change|not yours/.test(r.reason ?? ""));
    window.dispatchEvent(new CustomEvent(RELOAD_EVENT, { detail: { limited } }));
  }
}

/**
 * Merge changes from other people into `data` (and into `base`). Something this tab changed but hasn't
 * sent yet stays as it is here; it goes out next and wins.
 */
export function mergeOps(data: AppData, ops: Ops): AppData {
  const b = base ?? data;
  const nextData: AppData = { ...data };
  const nextBase: AppData = { ...b };
  for (const k of KINDS) {
    const ups = ops.upserts[k] ?? [];
    const dels = ops.deletes[k] ?? [];
    if (!ups.length && !dels.length) continue;
    const d = { ...(data[k] as Record<ID, Entity>) };
    const bb = { ...(b[k] as Record<ID, Entity>) };
    for (const e of ups) {
      const untouched = (data[k] as Record<ID, Entity>)[e.id] === (b[k] as Record<ID, Entity>)[e.id];
      if (untouched) d[e.id] = e;
      bb[e.id] = e;
    }
    for (const id of dels) {
      const untouched = (data[k] as Record<ID, Entity>)[id] === (b[k] as Record<ID, Entity>)[id];
      if (untouched) delete d[id];
      delete bb[id];
    }
    (nextData as unknown as Record<Kind, unknown>)[k] = d;
    (nextBase as unknown as Record<Kind, unknown>)[k] = bb;
  }
  base = nextBase;
  return nextData;
}

/** Apply the same remote changes to an undo snapshot, so Undo never brings back someone else's old version. */
export function rebaseSnapshot(snap: AppData, ops: Ops): AppData {
  const out: AppData = { ...snap };
  for (const k of KINDS) {
    const ups = ops.upserts[k] ?? [];
    const dels = ops.deletes[k] ?? [];
    if (!ups.length && !dels.length) continue;
    const m = { ...(snap[k] as Record<ID, Entity>) };
    for (const e of ups) m[e.id] = e;
    for (const id of dels) delete m[id];
    (out as unknown as Record<Kind, unknown>)[k] = m;
  }
  return out;
}

// ---- Live updates ----

/** Connected (again): which build of the app the server has now (see serverUpdate.ts). */
export const SERVER_BUILD_EVENT = "zomello-server-build";

type Listener = (online: boolean) => void;
const listeners = new Set<Listener>();
let online = true;
export const onServerConnection = (l: Listener) => (listeners.add(l), () => void listeners.delete(l));
const setOnline = (v: boolean) => {
  if (v === online) return;
  online = v;
  listeners.forEach((l) => l(v));
};

export function subscribe(handlers: {
  ops: (ops: Ops) => void;
  user: (doc: ReturnType<typeof userDoc>) => void;
  reload: () => void;
  invites: () => void;
  /** Connected (again), or something new for the inbox. */
  social: (connected: boolean) => void;
  chat: (e: { boardId: ID; message?: import("./social").Message; deleted?: number; new?: boolean }) => void;
}): () => void {
  let es: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let first = true;
  // When something last came in. The server pings every 20 s; a stream that goes quiet for longer is stuck
  // (often a proxy holding events back), so start over, which also catches up on what was missed.
  let heard = Date.now();
  const connect = () => {
    heard = Date.now();
    es = new EventSource(`/api/events?client=${clientId}`);
    es.onmessage = () => void (heard = Date.now());
    for (const kind of ["hello", "ping", "inbox", "chat", "ops", "user", "reload", "invites", "teams", "people", "openBoards"])
      es.addEventListener(kind, () => void (heard = Date.now()));
    es.addEventListener("hello", (e) => {
      setOnline(true);
      window.dispatchEvent(new CustomEvent(SERVER_BUILD_EVENT, { detail: (JSON.parse((e as MessageEvent).data) as { build?: string }).build }));
      // Reconnected after a gap: catch up on anything missed.
      if (!first) handlers.reload();
      first = false;
      handlers.invites();
      handlers.social(true);
    });
    es.addEventListener("inbox", () => handlers.social(false));
    es.addEventListener("chat", (e) => handlers.chat(JSON.parse((e as MessageEvent).data)));
    es.addEventListener("ops", (e) => handlers.ops(JSON.parse((e as MessageEvent).data)));
    es.addEventListener("user", (e) => handlers.user(JSON.parse((e as MessageEvent).data)));
    es.addEventListener("reload", () => handlers.reload());
    es.addEventListener("invites", () => handlers.invites());
    es.addEventListener("teams", () => window.dispatchEvent(new Event(TEAMS_EVENT)));
    es.addEventListener("people", () => window.dispatchEvent(new Event(PEOPLE_EVENT)));
    es.addEventListener("openBoards", () => window.dispatchEvent(new Event(OPEN_BOARDS_EVENT)));
    es.onerror = () => {
      es?.close();
      setOnline(false);
      if (closed) return;
      void getSession()
        .then((s) => !s.user && window.dispatchEvent(new Event(SIGNED_OUT_EVENT)))
        .catch(() => {});
      retry = setTimeout(connect, 3000);
    };
  };
  connect();
  const STALE = 50_000;
  const watchdog = setInterval(() => {
    if (closed || document.visibilityState !== "visible" || Date.now() - heard < STALE) return;
    clearTimeout(retry);
    es?.close();
    first = false;
    connect();
  }, 10_000);
  const onVisible = () => {
    if (document.visibilityState !== "visible" || closed || (es && es.readyState === EventSource.OPEN)) return;
    clearTimeout(retry);
    es?.close();
    connect();
  };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", onVisible);
  return () => {
    closed = true;
    clearInterval(watchdog);
    clearTimeout(retry);
    es?.close();
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("online", onVisible);
  };
}

// ---- Files ----

/** Whether this server makes big photos smaller when they're attached (an admin can turn it off). */
let serverShrinks = true;
export const setServerShrinks = (on: boolean) => void (serverShrinks = on);
export const serverShrinksPhotos = () => serverShrinks;

let sending = 0;
/** Files are on their way to the server. */
export const uploading = () => sending > 0;

/** Send a file to the server (a big photo made smaller first, unless `asIs`: it already was). Returns its path. */
export async function upload(file: File, opts?: { asIs?: boolean }): Promise<string> {
  sending++;
  try {
    return await sendFile(file, opts);
  } finally {
    sending--;
  }
}

async function sendFile(file: File, opts?: { asIs?: boolean }): Promise<string> {
  if (serverShrinks && !opts?.asIs) file = await shrinkPhoto(file);
  const res = await fetch("/api/attachment", {
    method: "POST",
    credentials: "same-origin",
    headers: { "x-name": encodeURIComponent(file.name) },
    body: file,
  });
  if (!res.ok) {
    const text = await res.text();
    let msg = text;
    try {
      msg = (JSON.parse(text) as { error?: string }).error ?? text;
    } catch {
      /* plain text */
    }
    if (res.status === 413 && !msg.includes("MB")) msg = tr("That file is too big for this server.");
    throw new Error(msg || tr("Couldn't send that file ({status})", { status: res.status }));
  }
  return res.text();
}
export const fileUrl = (rel: string) => `/api/file/${rel.split("/").map(encodeURIComponent).join("/")}`;
