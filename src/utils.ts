import { addDays, addMonths, addYears, differenceInCalendarDays, parseISO, startOfWeek } from "date-fns";
import type { Board, Card, DueFilter, FieldValue, Filter, GroupBy, LinkType, List, Priority, PriorityDef, Progress, Recurrence } from "./types";
import { tr, format } from "./i18n";

/** Random v4 UUID. `crypto.randomUUID` only exists on secure origins, and phones reach the PC over plain http. */
export const uid = (): string => {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

/**
 * The same UUID-shaped id every time for the same text (four FNV-1a hashes side by side). For things two
 * devices may each make on their own, like a repeating task's next instance, so the server keeps one.
 */
export const stableId = (seed: string): string => {
  const h = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b].map((start, k) => {
    let x = start >>> 0;
    for (let i = 0; i < seed.length; i++) x = Math.imul(x ^ seed.charCodeAt(i) ^ (k * 0x5bd1e995), 0x01000193) >>> 0;
    return x.toString(16).padStart(8, "0");
  }).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

export const todayISO = () => format(new Date(), "yyyy-MM-dd");
export const toISO = (d: Date) => format(d, "yyyy-MM-dd");
export const fromISO = (s: string) => parseISO(s);
export const prettyDate = (s: string) => {
  const d = parseISO(s);
  return format(d, d.getFullYear() === new Date().getFullYear() ? "MMM d" : "MMM d, yyyy");
};

/** "HH:mm" in the reader's own clock style ("5:30 PM" or "17:30"). */
export const prettyTime = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return format(new Date(2000, 0, 1, h || 0, m || 0), "p");
};

/** A date plus an optional time, e.g. "Oct 28, 5:30 PM". */
export const prettyDateTime = (date: string, time?: string | null) => (time ? `${prettyDate(date)}, ${prettyTime(time)}` : prettyDate(date));

const at = (day: string, time: string) => {
  const [h, m] = time.split(":").map(Number);
  const d = parseISO(day);
  d.setHours(h || 0, m || 0, 0, 0);
  return d;
};

/**
 * Where a card sits on the calendar: from its start to its due date, with the times when it has them.
 * `end` is exclusive (an all-day card ends at midnight after its last day). Null when it has no dates.
 */
export function cardSpan(c: Card): { start: Date; end: Date; allDay: boolean } | null {
  const first = c.startDate ?? c.dueDate;
  const last = c.dueDate ?? c.startDate;
  if (!first || !last) return null;
  const sameDay = first === last;
  if (!c.startTime && !c.dueTime) return { start: parseISO(first), end: addDays(parseISO(last), 1), allDay: true };
  let start: Date;
  let end: Date;
  if (c.startTime && c.dueTime) {
    start = at(first, c.startTime);
    end = at(last, c.dueTime);
  } else if (c.startTime) {
    start = at(first, c.startTime);
    end = sameDay ? new Date(+start + 3600e3) : addDays(parseISO(last), 1);
  } else {
    end = at(last, c.dueTime!);
    start = sameDay ? new Date(+end - 1800e3) : parseISO(first);
  }
  if (+end <= +start) end = new Date(+start + 1800e3);
  return { start, end, allDay: false };
}

/** The standard priorities, for boards without their own list (Customize > Priorities). */
export const PRIORITIES: PriorityDef[] = [
  { id: "urgent", name: tr("Urgent"), color: "#ef4444", icon: "!!" },
  { id: "important", name: tr("Important"), color: "#f97316", icon: "!" },
  { id: "medium", name: tr("Medium"), color: "#3b82f6" },
  { id: "low", name: tr("Low"), color: "#94a3b8", icon: "↓" },
];
/** A board's priorities, most important first. */
export const priorityList = (board?: Pick<Board, "priorities"> | null): PriorityDef[] =>
  board?.priorities?.length ? board.priorities : PRIORITIES;
/** Where a priority ranks on its board (0 = most important); unknown ones go last. */
export const priorityRank = (p: Priority, board?: Pick<Board, "priorities"> | null): number => {
  const list = priorityList(board);
  const i = list.findIndex((x) => x.id === p);
  return i < 0 ? list.length : i;
};
/** The usual priority for a new card: "medium", or the middle of a board's own list. */
export const defaultPriority = (board?: Pick<Board, "priorities"> | null): Priority => {
  const list = priorityList(board);
  return list.some((p) => p.id === "medium") ? "medium" : list[Math.floor((list.length - 1) / 2)].id;
};
export const PROGRESS: { id: Progress; name: string; color: string }[] = [
  { id: "notStarted", name: tr("Not started"), color: "#94a3b8" },
  { id: "inProgress", name: tr("In progress"), color: "#3b82f6" },
  { id: "waiting", name: tr("Waiting"), color: "#f59e0b" },
  { id: "onHold", name: tr("On hold"), color: "#a855f7" },
  { id: "completed", name: tr("Completed"), color: "#22c55e" },
];
export const priorityMeta = (p: Priority, board?: Pick<Board, "priorities"> | null): PriorityDef =>
  priorityList(board).find((x) => x.id === p) ?? PRIORITIES.find((x) => x.id === p) ?? { id: p, name: p, color: "#94a3b8" };
export const progressMeta = (p: Progress) => PROGRESS.find((x) => x.id === p)!;

export const PALETTE = [
  "#ef4444", "#f97316", "#eab308", "#22c55e", "#14b8a6",
  "#0ea5e9", "#6366f1", "#a855f7", "#ec4899", "#64748b",
];

export const emptyFilter = (): Filter => ({
  text: "",
  labelIds: [],
  priorities: [],
  progress: [],
  assignees: [],
  due: "any",
  relatedTo: null,
  relatedDeep: false,
  blocked: "any",
  noLabels: false,
  notLabelIds: [],
  fields: {},
  sprint: null,
});

/** How many choices are on in the Filter menu (words and "related to" not counted). */
export const filterChoiceCount = (f: Filter) =>
  f.labelIds.length + f.priorities.length + f.progress.length + f.assignees.length + (f.due !== "any" ? 1 : 0) +
  (f.blocked && f.blocked !== "any" ? 1 : 0) + (f.noLabels ? 1 : 0) + (f.sprint ? 1 : 0) + (f.notLabelIds?.length ?? 0) +
  Object.values(f.fields ?? {}).reduce((n, v) => n + v.length, 0);

export const filterIsActive = (f: Filter) => !!f.text || !!f.relatedTo || filterChoiceCount(f) > 0;

export type DueStatus = "overdue" | "today" | "soon" | "later" | "done" | null;

export function dueStatus(card: Card): DueStatus {
  if (!card.dueDate) return null;
  if (card.progress === "completed") return "done";
  const diff = differenceInCalendarDays(parseISO(card.dueDate), new Date());
  if (diff < 0) return "overdue";
  if (diff === 0) return "today";
  if (diff <= 3) return "soon";
  return "later";
}

export const isLate = (c: Card) => dueStatus(c) === "overdue";

function matchesDue(card: Card, due: DueFilter): boolean {
  if (due === "any") return true;
  if (due === "none") return !card.dueDate;
  if (!card.dueDate) return false;
  const diff = differenceInCalendarDays(parseISO(card.dueDate), new Date());
  if (due === "overdue") return diff < 0 && card.progress !== "completed";
  if (due === "today") return diff === 0;
  return diff >= 0 && diff <= 7;
}

export function cardText(card: Card): string {
  return [
    card.title,
    card.description,
    ...card.checklist.map((i) => i.text),
    ...card.comments.map((c) => c.text),
    ...card.attachments.map((a) => a.name),
  ]
    .join("\n")
    .toLowerCase();
}

/** Whether a card's custom field value is one of the filter's choices for that field. */
function matchesField(v: FieldValue | undefined, want: string[]): boolean {
  const empty = v == null || v === "" || v === false;
  return want.some((w) =>
    w === "set" ? !empty : w === "empty" ? empty : w === "yes" ? v === true : w === "no" ? v !== true : v === w,
  );
}

/** `cards` (every card) is needed for the Blocked choice; without it, that choice is ignored. */
export function matchesFilter(card: Card, f: Filter, cards?: Record<string, Card>): boolean {
  if (f.text && !cardText(card).includes(f.text.toLowerCase())) return false;
  if ((f.labelIds.length || f.noLabels) && !(f.labelIds.some((l) => card.labelIds.includes(l)) || (f.noLabels && card.labelIds.length === 0)))
    return false;
  if (f.sprint && (f.sprint === "none" ? !!card.sprintId : card.sprintId !== f.sprint)) return false;
  if (f.notLabelIds?.some((l) => card.labelIds.includes(l))) return false;
  if (f.blocked && f.blocked !== "any" && cards) {
    const b = card.progress !== "completed" && isBlocked(card, cards);
    if (b !== (f.blocked === "blocked")) return false;
  }
  for (const [id, want] of Object.entries(f.fields ?? {})) if (want.length && !matchesField(card.fields[id], want)) return false;
  if (f.priorities.length && !f.priorities.includes(card.priority)) return false;
  if (f.progress.length && !f.progress.includes(card.progress)) return false;
  if (f.assignees.length) {
    const wantsNone = f.assignees.includes("");
    const hit = f.assignees.some((a) => a && card.assignees.includes(a));
    if (!hit && !(wantsNone && card.assignees.length === 0)) return false;
  }
  return matchesDue(card, f.due);
}

export const byOrder = <T extends { order: number }>(a: T, b: T) => a.order - b.order;

export interface Group {
  id: string;
  title: string;
  color?: string;
  cards: Card[];
  /** The list this group represents (bucket grouping only). */
  list?: List;
  /** Patch applied to a card dropped into / created in this group; null = not droppable. */
  patch: ((card: Card | null) => Partial<Card>) | null;
}

/** Split a board's (already filtered) cards into columns for the chosen grouping. */
export function buildGroups(
  groupBy: GroupBy,
  board: Board,
  lists: List[],
  cards: Card[],
  people: string[],
): Group[] {
  const sorted = [...cards].sort(byOrder);
  switch (groupBy) {
    case "bucket":
      return lists.map((l) => ({
        id: l.id,
        title: l.title,
        list: l,
        cards: sorted.filter((c) => c.listId === l.id),
        patch: () => ({ listId: l.id }),
      }));
    case "progress":
      return PROGRESS.map((p) => ({
        id: `progress:${p.id}`,
        title: p.name,
        color: p.color,
        cards: sorted.filter((c) => c.progress === p.id),
        patch: () => ({ progress: p.id }),
      }));
    case "priority":
      return priorityList(board).map((p) => ({
        id: `priority:${p.id}`,
        title: p.name,
        color: p.color,
        cards: sorted.filter((c) => c.priority === p.id),
        patch: () => ({ priority: p.id }),
      }));
    case "assignee": {
      const names = Array.from(new Set([...people, ...cards.flatMap((c) => c.assignees)]));
      return [
        {
          id: "assignee:",
          title: tr("Unassigned"),
          cards: sorted.filter((c) => c.assignees.length === 0),
          patch: () => ({ assignees: [] }),
        },
        ...names.map((n) => ({
          id: `assignee:${n}`,
          title: n,
          color: colorFor(n),
          cards: sorted.filter((c) => c.assignees.includes(n)),
          patch: () => ({ assignees: [n] }),
        })),
      ];
    }
    case "label":
      return [
        {
          id: "label:",
          title: tr("No label"),
          cards: sorted.filter((c) => c.labelIds.length === 0),
          patch: null,
        },
        ...board.labels.map((l) => ({
          id: `label:${l.id}`,
          title: l.name || tr("Unnamed"),
          color: l.color,
          cards: sorted.filter((c) => c.labelIds.includes(l.id)),
          patch: null,
        })),
      ];
    case "due": {
      const today = new Date();
      const iso = (n: number) => toISO(addDays(today, n));
      const buckets: { id: string; title: string; color?: string; test: (c: Card) => boolean; due: string | null }[] = [
        { id: "late", title: tr("Late"), color: "#ef4444", test: (c) => isLate(c), due: iso(-1) },
        { id: "today", title: tr("Today"), color: "#f97316", test: (c) => c.dueDate === iso(0), due: iso(0) },
        { id: "tomorrow", title: tr("Tomorrow"), color: "#eab308", test: (c) => c.dueDate === iso(1), due: iso(1) },
        {
          id: "week", title: tr("This week"), color: "#3b82f6",
          test: (c) => !!c.dueDate && c.dueDate > iso(1) && c.dueDate <= iso(7), due: iso(7),
        },
        { id: "future", title: tr("Future"), test: (c) => !!c.dueDate && c.dueDate > iso(7), due: null },
        { id: "none", title: tr("No date"), test: (c) => !c.dueDate, due: null },
      ];
      return buckets.map((b) => ({
        id: `due:${b.id}`,
        title: b.title,
        color: b.color,
        // completed cards with a past date should not land in "Late"
        cards: sorted.filter((c) =>
          b.id === "future" ? b.test(c) || (!!c.dueDate && c.dueDate < iso(0) && !isLate(c)) : b.test(c),
        ),
        patch: b.id === "future" ? null : () => ({ dueDate: b.due }),
      }));
    }
  }
}

export function colorFor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

export const checklistStats = (c: Card) => ({
  done: c.checklist.filter((i) => i.done).length,
  total: c.checklist.length,
});

export const timeAgo = (ts: number) => {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return tr("just now");
  if (s < 3600) return tr("{floor}m ago", { floor: Math.floor(s / 60) });
  if (s < 86400) return tr("{floor}h ago", { floor: Math.floor(s / 3600) });
  if (s < 86400 * 7) return tr("{floor}d ago", { floor: Math.floor(s / 86400) });
  return format(ts, "MMM d, yyyy");
};

// ---- Recurrence ----
export const WEEKDAYS = [tr("Sun"), tr("Mon"), tr("Tue"), tr("Wed"), tr("Thu"), tr("Fri"), tr("Sat")];

/** The next date after `fromDate` (yyyy-MM-dd) that the rule produces, or null past `until`. */
export function nextRecurrenceDate(r: Recurrence, fromDate: string): string | null {
  const base = parseISO(fromDate);
  const n = Math.max(1, r.interval);
  let next: Date | null = null;
  if (r.freq === "daily") next = addDays(base, n);
  else if (r.freq === "monthly") next = addMonths(base, n);
  else if (r.freq === "yearly") next = addYears(base, n);
  else if (r.weekdays.length === 0) next = addDays(base, 7 * n);
  else {
    const week0 = startOfWeek(base);
    for (let i = 1; i <= 7 * n + 7 && !next; i++) {
      const d = addDays(base, i);
      const weeks = Math.round(differenceInCalendarDays(startOfWeek(d), week0) / 7);
      if (weeks % n === 0 && r.weekdays.includes(d.getDay())) next = d;
    }
  }
  if (!next) return null;
  const iso = toISO(next);
  return r.until && iso > r.until ? null : iso;
}

export function describeRecurrence(r: Recurrence): string {
  const n = Math.max(1, r.interval);
  const unit = { daily: "day", weekly: "week", monthly: "month", yearly: "year" }[r.freq];
  let s = n === 1 ? { daily: tr("Daily"), weekly: tr("Weekly"), monthly: tr("Monthly"), yearly: tr("Yearly") }[r.freq] : tr("Every {n} " + unit + "s", { n });
  if (r.freq === "weekly" && r.weekdays.length) {
    const days = [...r.weekdays].sort();
    s += days.join() === "1,2,3,4,5" ? tr(" on weekdays") : tr(" on {days}", { days: days.map((d) => WEEKDAYS[d]).join(", ") });
  }
  if (r.until) s += tr(" until {date}", { date: prettyDate(r.until) });
  return s;
}

export const RECURRENCE_PRESETS: { name: string; rule: Recurrence | null }[] = [
  { name: tr("Does not repeat"), rule: null },
  { name: tr("Daily"), rule: { freq: "daily", interval: 1, weekdays: [], until: null } },
  { name: tr("Weekdays"), rule: { freq: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5], until: null } },
  { name: tr("Weekly"), rule: { freq: "weekly", interval: 1, weekdays: [], until: null } },
  { name: tr("Every 2 weeks"), rule: { freq: "weekly", interval: 2, weekdays: [], until: null } },
  { name: tr("Monthly"), rule: { freq: "monthly", interval: 1, weekdays: [], until: null } },
  { name: tr("Yearly"), rule: { freq: "yearly", interval: 1, weekdays: [], until: null } },
];

// ---- Links ----
export const LINK_TYPES: { id: LinkType; name: string; inverse: LinkType }[] = [
  { id: "relates", name: tr("Related to"), inverse: "relates" },
  { id: "blocks", name: tr("Blocks"), inverse: "blockedBy" },
  { id: "blockedBy", name: tr("Blocked by"), inverse: "blocks" },
];
export const inverseLink = (t: LinkType) => LINK_TYPES.find((l) => l.id === t)!.inverse;
export const linkName = (t: LinkType) => LINK_TYPES.find((l) => l.id === t)!.name;

/** True when the card is blocked by at least one card that isn't completed yet. */
export const isBlocked = (c: Card, cards: Record<string, Card>) =>
  c.links.some((l) => l.type === "blockedBy" && cards[l.cardId] && cards[l.cardId].progress !== "completed");

// ---- Time tracking ----
export const trackedMs = (c: Card, now = Date.now()) =>
  c.time.reduce((sum, t) => sum + ((t.end ?? now) - t.start), 0);

export function formatDuration(ms: number, withSeconds = false): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (withSeconds) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  if (h === 0) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** Parses "1h30m", "1.5h", "45m", "90" (minutes), "1:30". Returns minutes or null. */
export function parseDuration(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, "");
  if (!s) return null;
  const colon = s.match(/^(\d+):(\d{1,2})$/);
  if (colon) return +colon[1] * 60 + +colon[2];
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(+s);
  const m = s.match(/^(?:(\d+(?:\.\d+)?)h)?(?:(\d+)m)?$/);
  if (!m || (!m[1] && !m[2])) return null;
  return Math.round((m[1] ? +m[1] * 60 : 0) + (m[2] ? +m[2] : 0));
}

// ---- Card aging ----
/** 0 = fresh, 1 = a week untouched, 2 = two weeks, 3 = four weeks+. */
export function agingLevel(c: Card): 0 | 1 | 2 | 3 {
  if (c.progress === "completed") return 0;
  const days = (Date.now() - c.updatedAt) / 86_400_000;
  return days >= 28 ? 3 : days >= 14 ? 2 : days >= 7 ? 1 : 0;
}

// ---- Board customization presets ----
export const GRADIENTS = [
  "linear-gradient(135deg, #2580c3 0%, #4fb0ec 100%)",
  "linear-gradient(135deg, #ec6a3f 0%, #f5a35c 100%)",
  "linear-gradient(135deg, #1f2937 0%, #4b5563 100%)",
  "linear-gradient(135deg, #6366f1 0%, #a855f7 100%)",
  "linear-gradient(135deg, #0f766e 0%, #22c55e 100%)",
  "linear-gradient(135deg, #be185d 0%, #f97316 100%)",
  "linear-gradient(135deg, #0ea5e9 0%, #22d3ee 50%, #a7f3d0 100%)",
  "linear-gradient(160deg, #0b1020 0%, #1e3a8a 60%, #2580c3 100%)",
];
export const BOARD_EMOJIS = [
  "📋", "🚀", "💼", "🏠", "🎧", "🎬", "🎵", "💻", "🛠️", "📈",
  "🎯", "🧪", "📚", "✈️", "💡", "🔥", "🌱", "🎨", "🖥️", "📦",
];

export const fileSize = (n?: number) =>
  n == null ? "" : n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`;

export const isImage = (name: string, mime?: string) =>
  (mime ?? "").startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(name);

// ---- Bucket sorting (display only; never rewrites a card's custom `order`) ----
export const SORT_MODES: { id: import("./types").SortMode; name: string; hint: string }[] = [
  { id: "custom", name: tr("Custom order"), hint: tr("Drag cards to arrange them") },
  { id: "due", name: tr("Due date"), hint: tr("Soonest first; no date last") },
  { id: "priority", name: tr("Priority"), hint: tr("Urgent first") },
  { id: "alpha", name: tr("Name (A to Z)"), hint: tr("Alphabetical") },
  { id: "progress", name: tr("Progress"), hint: tr("In progress, then not started") },
  { id: "created", name: tr("Newest"), hint: tr("Most recently created first") },
  { id: "updated", name: tr("Recently updated"), hint: tr("Last changed first") },
];
const PROG_RANK = { inProgress: 0, waiting: 1, notStarted: 2, onHold: 3, completed: 4 } as const;

export function sortCards(cards: Card[], mode: import("./types").SortMode, desc = false, board?: Pick<Board, "priorities">): Card[] {
  if (mode === "custom") return cards;
  const key = (c: Card): string | number => {
    switch (mode) {
      case "due": return c.dueDate ?? "9999-99-99";
      case "priority": return priorityRank(c.priority, board);
      case "alpha": return c.title.toLocaleLowerCase();
      case "progress": return PROG_RANK[c.progress];
      case "created": return -c.createdAt;
      case "updated": return -c.updatedAt;
    }
  };
  const out = [...cards].sort((a, b) => {
    const x = key(a), y = key(b);
    const cmp = typeof x === "string" ? x.localeCompare(y as string, undefined, { numeric: true }) : x - (y as number);
    return cmp || a.order - b.order;
  });
  return desc ? out.reverse() : out;
}

/** A board without what only its Zomello Server knows (for copies and board files). */
export function withoutServerBits(b: Board): Board {
  const { ownerId: _o, members: _m, mine: _i, chat: _c, style: _s, roles: _r, ...rest } = b;
  return rest;
}

/** Markdown → short plain-text preview. */
export const plainText = (md: string) =>
  md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(#{1,6}|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+\.)\s*/gm, "")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();

// ---- Custom fields ----
export function formatFieldValue(f: import("./types").FieldDef, v: import("./types").FieldValue): string {
  if (v == null || v === "") return "";
  switch (f.type) {
    case "checkbox": return v ? tr("Yes") : tr("No");
    case "select": return f.options.find((o) => o.id === v)?.label ?? "";
    case "date": return prettyDate(String(v));
    case "number": return Number(v).toLocaleString();
    default: return String(v);
  }
}

// ---- Task graph: sub-tasks (checklist links) and blocking links ----
/** Cards linked from this card's checklist (its sub-tasks). */
export const subtaskIds = (c: Card): string[] =>
  [...new Set(c.checklist.map((i) => i.cardId).filter((x): x is string => !!x))];

/** Is `to` reachable from `from` following `next`? */
function reaches(from: string, to: string, next: (id: string) => string[]): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...next(id));
  }
  return false;
}

/**
 * Why `targetId` can't become a sub-task of `parentId` (null = fine). A task can be a sub-task of several
 * parents, but a chain can never lead back to itself.
 */
export function subtaskLoopReason(parentId: string, targetId: string, cards: Record<string, Card>): string | null {
  if (parentId === targetId) return tr("This is the same task");
  if (cards[parentId] && subtaskIds(cards[parentId]).includes(targetId)) return tr("Already in this checklist");
  if (reaches(targetId, parentId, (id) => (cards[id] ? subtaskIds(cards[id]) : [])))
    return tr("Would create a loop: this task is above it in the chain");
  return null;
}

const blocksOf = (cards: Record<string, Card>) => (id: string) =>
  cards[id]?.links.filter((l) => l.type === "blocks").map((l) => l.cardId) ?? [];

/** Why "a <type> b" would make a blocking loop (null = fine). Related links are never loops. */
export function blockLoopReason(a: string, b: string, type: LinkType, cards: Record<string, Card>): string | null {
  if (a === b) return tr("This is the same task");
  if (type === "relates") return null;
  const [blocker, blocked] = type === "blocks" ? [a, b] : [b, a];
  if (reaches(blocked, blocker, blocksOf(cards))) return tr("Would create a loop: they'd end up blocking each other");
  return null;
}

/** card id → cards that have it as a sub-task. Cached per cards object, so tiles can share it. */
let parentCache: { cards: Record<string, Card> | null; map: Map<string, Card[]> } = { cards: null, map: new Map() };
export function parentIndex(cards: Record<string, Card>): Map<string, Card[]> {
  if (parentCache.cards === cards) return parentCache.map;
  const map = new Map<string, Card[]>();
  for (const c of Object.values(cards))
    for (const id of subtaskIds(c)) map.set(id, [...(map.get(id) ?? []), c]);
  parentCache = { cards, map };
  return map;
}

/** The card plus everything related to it: parents, sub-tasks and linked cards (optionally the whole chain). */
export function relatedSet(id: string, cards: Record<string, Card>, deep: boolean): Set<string> {
  const parents = parentIndex(cards);
  const neighbours = (cid: string) => {
    const c = cards[cid];
    if (!c) return [];
    return [...(parents.get(cid) ?? []).map((p) => p.id), ...subtaskIds(c), ...c.links.map((l) => l.cardId)];
  };
  const out = new Set([id]);
  let frontier = [id];
  while (frontier.length) {
    const next: string[] = [];
    for (const cid of frontier) for (const n of neighbours(cid)) if (!out.has(n)) (out.add(n), next.push(n));
    if (!deep) break;
    frontier = next;
  }
  return out;
}

/** "1 card", "3 cards". */
export { plural } from "./i18n";

/** Category names in use by these boards, A–Z. */
/** Every category: those boards are in, plus empty ones made as sections (`extra`). */
export function boardCategories(boards: { category?: string | null }[], extra: string[] = []): string[] {
  return [...new Set([...boards.map((b) => b.category), ...extra].filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b));
}

/**
 * The parts of the screen covered by the phone's status bar, notch and gesture bar (all 0 on a
 * computer), so menus and pop-ups can stay clear of them.
 */
export function safeArea(): { top: number; bottom: number; left: number; right: number } {
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;visibility:hidden;pointer-events:none;padding:var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left)";
  document.body.append(probe);
  const cs = getComputedStyle(probe);
  const r = { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0, right: parseFloat(cs.paddingRight) || 0 };
  probe.remove();
  return r;
}

/** White or near-black, whichever has more contrast on `hex` (WCAG relative luminance). */
export function textOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#fff";
  const n = parseInt(m[1], 16);
  const lin = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const l = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.0601 ? "#fff" : "#0a0c10";
}
