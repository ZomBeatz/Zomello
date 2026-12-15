import { boardPeople } from "./assign";
/**
 * AI hand-off: Zomello never talks to an AI itself. These helpers build prompts / exports you paste into
 * any assistant, and read its reply (a small JSON format — or just a bullet list) back into the app.
 */
import type { BadgeKey, Board, Card, FieldDef, ID, List, Priority, Progress } from "./types";
import { FEATURES, featureOn, type Feature } from "./features";
import { useStore } from "./store";
import {
  byOrder, describeRecurrence, formatDuration, formatFieldValue, parseDuration, GRADIENTS, PALETTE, priorityMeta, priorityRank, subtaskIds,
  trackedMs, uid,
} from "./utils";
import type { ImportedBoard } from "./importers";
import { tr } from "./i18n";

/** Today's date where the person is (toISOString would give UTC's, a day off in the evening or morning). */
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Short, stable handle for a card in exports and AI replies. */
export const shortId = (id: ID) => id.replace(/-/g, "").slice(0, 8);

// ------------------------------------------------------------------ reply format

export interface AiCard {
  title: string;
  description?: string;
  labels?: string[];
  priority?: Priority;
  progress?: Progress;
  start?: string;
  due?: string;
  assignees?: string[];
  checklist?: (string | { text: string; done?: boolean })[];
  /** Created as their own cards in the same bucket and linked from this card's checklist. */
  subtasks?: AiCard[];
  /** Custom field values by field name. */
  fields?: Record<string, string | number | boolean>;
  /** e.g. "2h", "45m" */
  estimate?: string;
  /** The bucket (by name) a new card goes into; otherwise the one picked in Zomello. */
  bucket?: string;
  /** A cover color, "#rrggbb". */
  cover?: string;
}

export interface AiUpdate {
  id: string;
  /** The card's current title, for when the id is missing or wrong. */
  card?: string;
  title?: string;
  description?: string;
  appendDescription?: string;
  progress?: Progress;
  priority?: Priority;
  due?: string | null;
  labels?: string[];
  addLabels?: string[];
  assignees?: string[];
  /** Added as a note on the card. */
  note?: string;
  /** Replaces the whole checklist. */
  checklist?: (string | { text: string; done?: boolean })[];
  addChecklist?: string[];
  /** Tick (or with uncheckItems, untick) checklist items with this text. */
  checkItems?: string[];
  uncheckItems?: string[];
  removeChecklist?: string[];
  addSubtasks?: AiCard[];
  /** Move to the bucket with this name. */
  bucket?: string;
  /** Move to another board with this name (into `bucket` there, else its first bucket). */
  board?: string;
  archive?: boolean;
  estimate?: string;
  /** A cover color "#rrggbb", or null to remove it. */
  cover?: string | null;
}

/** Changes to the board itself (its name, buckets and labels). */
export interface AiBoardChanges {
  title?: string;
  description?: string;
  addBuckets?: string[];
  renameBuckets?: { from: string; to: string }[];
  /** Archive buckets (and the cards still in them). */
  archiveBuckets?: string[];
  /** Bucket names in the order they should be. */
  bucketOrder?: string[];
  addLabels?: { name: string; color?: string }[];
  renameLabels?: { from: string; to?: string; color?: string }[];
  removeLabels?: string[];
  /** How the board looks. */
  look?: AiLook;
  /** Feature groups to turn on (Settings > Features), for example "looks" or "views". */
  turnOnFeatures?: string[];
}

export interface AiLook {
  color?: string;
  icon?: string;
  /** "none", a color "#rrggbb", or "gradient 1" to "gradient 8". */
  background?: string;
  columnWidth?: "narrow" | "normal" | "wide";
  compact?: boolean;
  labelStyle?: "text" | "bar";
  /** What cards show: dates, checklist, assignees, priority, description, notes, links, time, attachments, images. */
  showOnCards?: Record<string, "off" | "icon" | "full">;
  aging?: boolean;
}

/** Feature groups the AI may turn on. */
const AI_FEATURES: Feature[] = ["planning", "linking", "time", "fields", "views", "automation", "looks", "sprints"];

export interface AiReply {
  zomello?: number;
  cards?: AiCard[];
  board?: { title: string; description?: string; labels?: { name: string; color?: string }[]; buckets: { title: string; cards?: AiCard[] }[] };
  boardChanges?: AiBoardChanges;
  updates?: AiUpdate[];
}

const FORMAT_SPEC = `type Card = {
  title: string;
  description?: string;        // Markdown allowed
  labels?: string[];           // label names (prefer the existing ones)
  priority?: "urgent" | "important" | "medium" | "low";
  progress?: Progress;
  start?: "YYYY-MM-DD"; due?: "YYYY-MM-DD";
  assignees?: string[];        // people's names
  checklist?: string[];        // small steps
  subtasks?: Card[];           // bigger pieces that deserve their own card
  fields?: { [fieldName: string]: string | number | boolean };
  estimate?: string;           // e.g. "2h", "45m"
  bucket?: string;             // which bucket it goes in, by name
  cover?: "#rrggbb";           // a colored band on the card
}`;

const UPDATE_SPEC = `type Update = {
  id: string;                  // the card's id from the list, e.g. "a1b2c3d4"
  title?: string;              // a new title
  description?: string; appendDescription?: string;
  progress?: Progress;         // "completed" marks it done
  priority?: "urgent" | "important" | "medium" | "low";
  due?: "YYYY-MM-DD" | null;
  labels?: string[]; addLabels?: string[]; assignees?: string[];
  note?: string;               // your findings / reasoning, added as a note on the card
  checklist?: string[];        // replaces the whole checklist
  addChecklist?: string[];
  checkItems?: string[];       // tick these checklist items (by their text)
  uncheckItems?: string[];
  removeChecklist?: string[];  // remove these checklist items (by their text)
  addSubtasks?: Card[];
  bucket?: string;             // move to the bucket with this name
  board?: string;              // move to another of my boards, by name
  archive?: boolean;           // put it away (it can be brought back)
  estimate?: string;
  cover?: "#rrggbb" | null;    // a colored band on the card (null removes it)
}`;

const BOARD_SPEC = `type BoardChanges = {     // changes to the board itself
  title?: string; description?: string;          // the board's name and its "About this board" text
  addBuckets?: string[];
  renameBuckets?: { from: string; to: string }[];
  archiveBuckets?: string[];                     // also puts away the cards still in them
  bucketOrder?: string[];                        // every bucket's name, in the new order
  addLabels?: { name: string; color?: "#rrggbb" }[];
  renameLabels?: { from: string; to?: string; color?: "#rrggbb" }[];
  removeLabels?: string[];
  look?: {                                       // how the board looks
    color?: "#rrggbb"; icon?: string;            // icon: one emoji
    background?: "none" | "#rrggbb" | "gradient 1" … "gradient 8";
    columnWidth?: "narrow" | "normal" | "wide"; compact?: boolean; labelStyle?: "text" | "bar";
    showOnCards?: { [part in "dates" | "checklist" | "assignees" | "priority" | "description" | "notes" | "links" | "time" | "attachments" | "images"]?: "off" | "icon" | "full" };
    aging?: boolean;                             // fade cards nobody touched in a while
  };
  turnOnFeatures?: ("planning" | "linking" | "time" | "fields" | "views" | "automation" | "looks" | "sprints")[];  // app features the board needs
}`;

// ------------------------------------------------------------------ context

function boardContext(board: Board, lists: List[], people: string[]) {
  const lines = [
    tr("Board: \"{title}\"", { title: board.title }),
    ...(board.description.trim() ? [tr("About this board:\n{description}", { description: board.description.trim() })] : []),
    tr("Buckets (in order): {n}", { n: lists.map((l) => `"${l.title}"`).join(", ") || tr("none yet") }),
    tr("Labels: {n}", { n: board.labels.map((l) => `"${l.name}"`).join(", ") || "none" }),
    tr("People: {n}", { n: people.map((p) => `"${p}"`).join(", ") || "none" }),
  ];
  if (board.fields.length) lines.push(tr("Custom fields:\n{map}", { map: board.fields.map((f) => `  - ${fieldSpec(f)}`).join("\n") }));
  lines.push(tr("Today is {slice}.", { slice: localToday() }));
  return lines.join("\n");
}

const fieldSpec = (f: FieldDef) =>
  `"${f.name}" (${f.type === "select" ? tr("one of: {map}", { map: f.options.map((o) => `"${o.label}"`).join(", ") }) : f.type})`;

const liveLists = (boardId: ID) =>
  Object.values(useStore.getState().data.lists)
    .filter((l) => l.boardId === boardId && !l.archived)
    .sort(byOrder);

// ------------------------------------------------------------------ prompts

export function promptAddCards(boardId: ID, listId: ID, request: string): string {
  const { data } = useStore.getState();
  const cards = Object.values(data.cards).filter((c) => c.boardId === boardId && !c.archived);
  return buildPrompt({ task: "add", boardId, listId, cards, request, scope: data.boards[boardId].title });
}

/** Home > Make a board with AI: the answers to "Help me describe it", turned into lines for the AI. */
export interface BoardBrief {
  buckets?: "auto" | "stages" | "phases" | "areas" | "people";
  detail?: "auto" | "short" | "checklists" | "full";
  who?: "auto" | "me" | "team" | "group";
  when?: string;
  noLabels?: boolean;
}
export function briefLines(brief: BoardBrief | undefined, noDates?: boolean): string[] {
  if (!brief) return [];
  const out: string[] = [];
  const buckets = {
    stages: "Buckets: the stages of the work, like To do, Doing, Done.",
    phases: "Buckets: phases or weeks, in the order they happen.",
    areas: "Buckets: the areas or topics of the work.",
    people: "Buckets: one per person.",
  } as const;
  const detail = {
    short: "Keep it light: short card titles, no checklists or notes.",
    checklists: "Give bigger cards a checklist of steps.",
    full: "Be thorough: notes, checklists, priorities and time estimates on cards.",
  } as const;
  const who = {
    me: "It's just for me.",
    team: "It's for a team: assign cards to the people listed where it makes sense.",
    group: "It's for a family or group of friends: keep the wording friendly and simple.",
  } as const;
  if (brief.buckets && brief.buckets !== "auto") out.push(buckets[brief.buckets]);
  if (brief.detail && brief.detail !== "auto") out.push(detail[brief.detail]);
  if (brief.who && brief.who !== "auto") out.push(who[brief.who]);
  if (brief.when?.trim()) out.push(`Timeframe: ${brief.when.trim()}.${noDates ? " Use it to put the work in order, but don't set dates." : ""}`);
  if (brief.noLabels) out.push("Don't add labels.");
  return out;
}

export function promptNewBoard(request: string, options?: AiOptions, brief?: BoardBrief): string {
  const { data } = useStore.getState();
  const details = briefLines(brief, options?.noDates);
  return `You're helping me set up a new board in my task board app (Zomello). It's a kanban board app: a board has buckets (columns) and cards.

## What the board is for
${request.trim() || tr("(describe the project here)")}
${details.length ? `\n## Details\n${details.map((l) => `- ${l}`).join("\n")}\n` : ""}
People who can be assigned: ${data.settings.people.map((p) => `"${p}"`).join(", ") || tr("just me")}
Today is ${localToday()}.

## How to answer
Reply with ONE \`\`\`json code block in this shape:
{
  "zomello": 1,
  "board": {
    "title": string,
    "description": string,         // a line or two: what the board is for
    "labels": [ { "name": string, "color": "#rrggbb" } ],
    "buckets": [ { "title": string, "cards": [ Card, ... ] } ]
  }
}

${FORMAT_SPEC}

Use 3 to 6 buckets that fit the work${brief?.buckets && brief.buckets !== "auto" ? "" : " (e.g. a workflow like To do / Doing / Done, or phases)"}. Keep titles short and actionable.${options?.noDates ? "\nDon't set start or due dates." : ""}`;
}

/** What the AI is asked to do. "add" and "tidy" are for any board; "workorder" is for coding assistants. */
export type AiTask = "add" | "tidy" | "reorganize" | "breakdown" | "prioritize" | "status" | "workorder" | "custom" | "newBoard" | "none";
/** Older name, still used by "Copy work order". */
export type DelegateTask = AiTask;

export interface AiTaskInfo {
  id: AiTask;
  name: string;
  /** One line under the name. */
  hint: string;
  ask: string;
  /** The answer comes back as changes to apply. */
  replies: boolean;
  /** What the request box asks for. */
  placeholder: string;
}

export const AI_TASKS: AiTaskInfo[] = [
  {
    id: "add",
    name: tr("Add cards"),
    hint: tr("New cards for what you describe"),
    ask: tr("Add the cards I need for what I describe below. Don't repeat cards that are already on the board: if one already covers something, update it instead."),
    replies: true,
    placeholder: tr("e.g. Cards for setting up a home media server, including hardware and backups"),
  },
  {
    id: "tidy",
    name: tr("Update and tidy"),
    hint: tr("Mark things done, move cards, fix checklists"),
    ask: tr("Bring these cards up to date with what I tell you below: mark finished cards and checklist items as done, move cards to the right bucket, fix titles and checklists, and add cards that are missing. Leave everything else as it is."),
    replies: true,
    placeholder: tr("e.g. I finished the sign-ups and the logo. The listing is waiting on a reply."),
  },
  {
    id: "reorganize",
    name: tr("Reorganize"),
    hint: tr("Buckets, labels, looks and cards, all at once"),
    ask: tr("Reorganize this board the way I describe below. You can change the board itself (its name, description, buckets, labels and how it looks) as well as any of the cards. Keep the cards' content unless I say otherwise."),
    replies: true,
    placeholder: tr("e.g. Split To do into This week and Later, and give every card a label"),
  },
  {
    id: "breakdown",
    name: tr("Break down"),
    hint: tr("Split big cards into steps"),
    ask: tr("Break each card into concrete steps. Small steps go in addChecklist; pieces big enough to be their own task go in addSubtasks."),
    replies: true,
    placeholder: tr("Anything the AI should know (optional)"),
  },
  {
    id: "prioritize",
    name: tr("Prioritize"),
    hint: tr("Priorities and time estimates"),
    ask: tr("Set a sensible priority and a time estimate for each card. Explain your reasoning briefly in a note."),
    replies: true,
    placeholder: tr("Anything the AI should know (optional)"),
  },
  {
    id: "status",
    name: tr("Summarize"),
    hint: tr("A short status report to read"),
    ask: tr("Write me a short status summary: what's done, what's in progress, what's blocked or late, and what I should focus on next. Plain text is fine, no JSON needed."),
    replies: false,
    placeholder: tr("Anything the AI should know (optional)"),
  },
  {
    id: "newBoard",
    name: tr("Plan a new board"),
    hint: tr("A whole board from a goal"),
    ask: "",
    replies: true,
    placeholder: tr("e.g. Plan the launch of my new podcast: recording setup, first 5 episodes, artwork, publishing"),
  },
  {
    id: "workorder",
    name: tr("Coding work order"),
    hint: tr("For a coding assistant to work through"),
    ask: `Work through the numbered items below, in order (most important first). For each one:
1. Do it: fix the bug / build the feature / complete the task. Ask me if something is ambiguous rather than guessing.
2. Check it works (build, run, test as appropriate).
3. Report back: what you changed, anything I should know or test, and follow-ups you noticed.
When you're finished (or if you stop part-way), reply with the status JSON below: mark finished items "completed", partly done ones "inProgress", ones you can't finish without the user "waiting", and put your summary in each item's note. Add follow-ups with addChecklist or addSubtasks.`,
    replies: true,
    placeholder: tr("Anything the assistant should know (optional)"),
  },
  {
    id: "custom",
    name: tr("Something else"),
    hint: tr("Say what you want done"),
    ask: "",
    replies: true,
    placeholder: tr("What should the AI do with these cards?"),
  },
];
/** Older list, for the tasks "Copy work order" and tests use. */
export const DELEGATE_TASKS = AI_TASKS;

export interface AiOptions {
  /** Don't set start or due dates. */
  noDates?: boolean;
  /** Only use the board's labels; don't make new ones. */
  onlyLabels?: boolean;
}

/**
 * The prompt for any task on a board: the board, its cards with their ids, what's needed, and a reply
 * format that can add cards and change existing ones in one go.
 */
export function buildPrompt(o: {
  task: AiTask;
  boardId: ID;
  cards: Card[];
  request: string;
  scope: string;
  /** Where new cards go when the AI doesn't name a bucket. */
  listId?: ID;
  options?: AiOptions;
}): string {
  const { data } = useStore.getState();
  const board = data.boards[o.boardId];
  const t = AI_TASKS.find((x) => x.id === o.task) ?? AI_TASKS[0];
  const body = exportMarkdown(o.boardId, o.cards, { heading: o.scope, numbered: o.task === "workorder" });
  if (o.task === "none") return body;
  const request = o.request.trim();
  const ask =
    o.task === "custom"
      ? request || tr("(describe what you want done)")
      : request
        ? `${t.ask}\n\n${o.task === "add" || o.task === "tidy" ? "" : "Also: "}${request}`
        : o.task === "add" || o.task === "tidy"
          ? `${t.ask}\n\n${tr("(describe it here)")}`
          : t.ask;
  const rules = ruleLines(board, o.options);
  const others = Object.values(data.boards).filter((b) => !b.archived && b.id !== o.boardId).map((b) => `"${b.title}"`);
  const list = o.listId ? data.lists[o.listId] : undefined;
  return `You're helping me with my task board app (Zomello). A board has buckets (columns) of cards.

## The board
${boardContext(board, liveLists(o.boardId), boardPeople(data, o.boardId))}${others.length ? `\nMy other boards: ${others.join(", ")}` : ""}

## What I need
${ask}

## The cards${o.cards.length ? "" : "\n(none yet)"}
${o.cards.length ? body : ""}${
    t.replies
      ? `
## How to answer
Explain whatever you like, then include ONE \`\`\`json code block with your changes, so I can apply them in one go:
{ "zomello": 1, "boardChanges": BoardChanges, "cards": [ Card, ... ], "updates": [ Update, ... ] }

"boardChanges" changes the board itself. "cards" are new cards to add${list ? ` (they go in "${list.title}" unless you give a bucket)` : ""}. "updates" change cards that already exist. Leave out any of them you don't need. Board changes happen first, so new cards and moves can use new or renamed buckets.

${BOARD_SPEC}

${FORMAT_SPEC}

${UPDATE_SPEC}

Only include the fields you want to change. Use the ids exactly as given. Keep titles short; put detail in the description or checklist.${rules ? `\n${rules}` : ""}`
      : rules
        ? `\n${rules}`
        : ""
  }`;
}

function ruleLines(board: Board, options?: AiOptions) {
  const out: string[] = [];
  if (options?.noDates) out.push("Don't set start or due dates.");
  if (options?.onlyLabels) out.push(`Only use these labels: ${board.labels.map((l) => `"${l.name}"`).join(", ") || "none"}. Don't make new ones.`);
  return out.join("\n");
}

/** Statuses in copied cards. */
export const PROGRESS_EN: Record<Card["progress"], string> = { notStarted: "Not started", inProgress: "In progress", waiting: "Waiting", onHold: "On hold", completed: "Completed" };

/** Markdown description of cards for an AI (or a person). */
export function exportMarkdown(
  boardId: ID,
  cards: Card[],
  opts: { heading?: string; notes?: boolean; checklists?: boolean; done?: boolean; numbered?: boolean } = {},
): string {
  const { data } = useStore.getState();
  const board = data.boards[boardId];
  const lists = liveLists(boardId);
  const label = (id: ID) => board.labels.find((l) => l.id === id)?.name;
  const shown = cards.filter((c) => opts.done !== false || c.progress !== "completed");
  const out: string[] = [`# ${opts.heading ?? board.title}`, ""];
  const listIndex = new Map(lists.map((l, i) => [l.id, i]));
  // Work orders: one numbered list, most important first. Otherwise: grouped by bucket.
  const groups: { title: string | null; cards: Card[] }[] = opts.numbered
    ? [
        {
          title: null,
          cards: [...shown].sort(
            (a, b) => priorityRank(a.priority, board) - priorityRank(b.priority, board) || (listIndex.get(a.listId) ?? 0) - (listIndex.get(b.listId) ?? 0) || byOrder(a, b),
          ),
        },
      ]
    : lists.map((l) => ({ title: l.title, cards: shown.filter((c) => c.listId === l.id).sort(byOrder) })).filter((g) => g.cards.length);
  // A single bucket doesn't need its own heading under the export title.
  const showListHeadings = groups.length > 1 || (groups[0]?.title && !(opts.heading ?? "").includes(groups[0].title));
  let n = 0;
  for (const g of groups) {
    if (g.title && showListHeadings) out.push(`## ${g.title}`, "");
    for (const c of g.cards) {
      n++;
      const meta = [
        `id: ${shortId(c.id)}`,
        opts.numbered && `bucket: ${data.lists[c.listId]?.title}`,
        // This line and the headings below stay in English, so Paste cards can read them in any language.
        PROGRESS_EN[c.progress],
        `priority: ${board.priorities?.length ? priorityMeta(c.priority, board).name : c.priority}`,
        c.startDate && `start ${c.startDate}`,
        c.dueDate && `due ${c.dueDate}`,
        c.labelIds.length && `labels: ${c.labelIds.map(label).filter(Boolean).join(", ")}`,
        c.assignees.length && `assigned: ${c.assignees.join(", ")}`,
        c.recurrence && `repeats: ${describeRecurrence(c.recurrence)}`,
        c.estimate && `estimate ${formatDuration(c.estimate * 60_000)}`,
        trackedMs(c) > 0 && `tracked ${formatDuration(trackedMs(c))}`,
      ].filter(Boolean);
      out.push(`### ${opts.numbered ? `${n}. ` : ""}${c.title}`, `_${meta.join(" · ")}_`);
      for (const f of board.fields) {
        const v = formatFieldValue(f, c.fields[f.id] ?? null);
        if (v) out.push(`- **${f.name}:** ${v}`);
      }
      const parents = Object.values(data.cards).filter((p) => subtaskIds(p).includes(c.id));
      if (parents.length) out.push(`- **Sub-task of:** ${parents.map((p) => p.title).join(", ")}`);
      for (const ln of c.links) {
        const o = data.cards[ln.cardId];
        if (o) out.push(`- **${ln.type === "blocks" ? "Blocks" : ln.type === "blockedBy" ? "Blocked by" : "Related to"}:** ${o.title}`);
      }
      if (c.description.trim()) out.push("", c.description.trim());
      if (opts.checklists !== false && c.checklist.length) {
        out.push("", "Checklist:");
        for (const i of c.checklist) out.push(`- [${i.done ? "x" : " "}] ${i.cardId ? data.cards[i.cardId]?.title ?? i.text : i.text}`);
      }
      if (opts.notes !== false && c.comments.length) {
        out.push("", "Notes:");
        for (const n of [...c.comments].reverse()) out.push(`> ${n.text.replace(/\n/g, "\n> ")}`);
      }
      const links = c.attachments.filter((a) => !a.stored);
      if (links.length) out.push("", `Links: ${links.map((a) => `[${a.name}](${a.url})`).join(", ")}`);
      out.push("");
    }
  }
  return out.join("\n").trim() + "\n";
}

export function promptDelegate(boardId: ID, cards: Card[], task: DelegateTask, custom: string, scope: string, options?: AiOptions): string {
  return buildPrompt({ task, boardId, cards, request: custom, scope, options });
}

export function promptBreakdownCard(cardId: ID): string {
  const { data } = useStore.getState();
  const c = data.cards[cardId];
  return promptDelegate(c.boardId, [c], "breakdown", "", tr("Card: {title}", { title: c.title }));
}

// ------------------------------------------------------------------ reading a reply

/** Pull the JSON out of an AI reply; falls back to treating a bullet list as cards. */
export function parseReply(text: string): AiReply {
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1].trim());
  const candidates = [...fenced, text.trim()];
  for (const c of candidates) {
    const start = c.search(/[{[]/);
    if (start < 0) continue;
    try {
      const v = JSON.parse(c.slice(start));
      if (Array.isArray(v)) return { cards: v.map(asCard) };
      if (v && typeof v === "object") return v as AiReply;
    } catch {
      /* try the next candidate */
    }
  }
  // Plain list: "- Card" lines become cards; indented lines become their checklist.
  const cards: AiCard[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.match(/^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/);
    if (!m) continue;
    const t = m[2].replace(/\*\*/g, "").trim();
    if (m[1].length >= 2 && cards.length) (cards[cards.length - 1].checklist ??= []).push(t);
    else cards.push({ title: t });
  }
  if (cards.length) return { cards };
  throw new Error(tr("Couldn't find any cards or updates in that text. Paste the AI's whole reply (with its ```json block)."));
}

const asCard = (v: unknown): AiCard => (typeof v === "string" ? { title: v } : (v as AiCard));

export function summarizeReply(r: AiReply) {
  const count = (cs?: AiCard[]): number => (cs ?? []).reduce((n, c) => n + 1 + count(c.subtasks), 0);
  return {
    cards: count(r.cards),
    board: r.board ? { title: r.board.title, buckets: r.board.buckets.length, cards: r.board.buckets.reduce((n, b) => n + count(b.cards), 0) } : null,
    updates: r.updates?.length ?? 0,
    boardChanges: r.boardChanges ? Object.values(r.boardChanges).filter((v) => v !== undefined && (!Array.isArray(v) || v.length)).length : 0,
  };
}

function withoutDates(r: AiReply): AiReply {
  const card = (c: AiCard): AiCard => ({ ...asCard(c), start: undefined, due: undefined, subtasks: asCard(c).subtasks?.map(card) });
  return {
    ...r,
    cards: r.cards?.map(card),
    board: r.board && { ...r.board, buckets: r.board.buckets.map((b) => ({ ...b, cards: b.cards?.map(card) })) },
    updates: r.updates?.map((u) => ({ ...u, due: undefined, addSubtasks: u.addSubtasks?.map(card) })),
  };
}

// ------------------------------------------------------------------ what a reply will do

export interface AiChange {
  /** Pass the keys you want to `pickReply`. */
  key: string;
  group: "newBoard" | "board" | "new" | "cards" | "problem";
  text: string;
}

const q = (s: string) => `“${s}”`;

/** Every change a reply makes, one line each, so people can see (and untick) them before applying. */
export function describeReply(r: AiReply, boardId: ID | null): AiChange[] {
  const { data } = useStore.getState();
  const out: AiChange[] = [];
  if (r.board) {
    const n = r.board.buckets.reduce((k, b) => k + (b.cards?.length ?? 0), 0);
    out.push({
      key: "nb",
      group: "newBoard",
      text: tr("New board {title}: {buckets}, {cards}", {
        title: q(r.board.title || tr("New board")),
        buckets: r.board.buckets.map((b) => b.title).join(", "),
        cards: n === 1 ? tr("1 card") : tr("{n} cards", { n }),
      }),
    });
  }
  const b = r.boardChanges;
  if (b && boardId) {
    if (b.title) out.push({ key: "bc:title", group: "board", text: tr("Rename the board to {title}", { title: q(b.title) }) });
    if (b.description !== undefined) out.push({ key: "bc:description", group: "board", text: tr("Change “About this board”") });
    (b.addBuckets ?? []).forEach((n, i) => out.push({ key: `bc:ab:${i}`, group: "board", text: tr("Add the bucket {name}", { name: q(n) }) }));
    (b.renameBuckets ?? []).forEach((x, i) => out.push({ key: `bc:rb:${i}`, group: "board", text: tr("Rename the bucket {from} to {to}", { from: q(x.from), to: q(x.to) }) }));
    (b.archiveBuckets ?? []).forEach((n, i) => {
      const l = liveLists(boardId).find((x) => sameName(x.title, n));
      const k = l ? Object.values(data.cards).filter((c) => c.listId === l.id && !c.archived).length : 0;
      out.push({ key: `bc:xb:${i}`, group: "board", text: k ? tr("Archive the bucket {name} and its {count}", { name: q(n), count: k === 1 ? tr("1 card") : tr("{n} cards", { n: k }) }) : tr("Archive the bucket {name}", { name: q(n) }) });
    });
    if (b.bucketOrder?.length) out.push({ key: "bc:order", group: "board", text: tr("Put the buckets in this order: {order}", { order: b.bucketOrder.join(", ") }) });
    (b.addLabels ?? []).forEach((l, i) => out.push({ key: `bc:al:${i}`, group: "board", text: tr("Add the label {name}", { name: q(l.name) }) }));
    (b.renameLabels ?? []).forEach((l, i) => out.push({ key: `bc:rl:${i}`, group: "board", text: l.to ? tr("Rename the label {from} to {to}", { from: q(l.from), to: q(l.to) }) : tr("Change the color of the label {name}", { name: q(l.from) }) }));
    (b.removeLabels ?? []).forEach((n, i) => out.push({ key: `bc:xl:${i}`, group: "board", text: tr("Remove the label {name}", { name: q(n) }) }));
    if (b.look && Object.keys(b.look).length) {
      const l = b.look;
      const bits = [
        l.color && tr("color"),
        l.icon !== undefined && (l.icon ? tr("icon {icon}", { icon: l.icon }) : tr("no icon")),
        l.background && tr("background"),
        l.columnWidth && (l.columnWidth === "wide" ? tr("wide buckets") : l.columnWidth === "narrow" ? tr("narrow buckets") : tr("normal buckets")),
        l.compact !== undefined && (l.compact ? tr("compact cards") : tr("roomy cards")),
        l.labelStyle && (l.labelStyle === "bar" ? tr("labels as bars") : tr("labels as text")),
        l.showOnCards && Object.keys(l.showOnCards).length && tr("what cards show"),
        l.aging !== undefined && (l.aging ? tr("fade untouched cards") : tr("don't fade cards")),
      ].filter(Boolean);
      if (bits.length) out.push({ key: "bc:look", group: "board", text: tr("Change how the board looks: {what}", { what: bits.join(", ") }) });
    }
    const feats = (b.turnOnFeatures ?? []).filter((f) => AI_FEATURES.includes(f as Feature) && !featureOn(data.settings, f as Feature));
    if (feats.length)
      out.push({ key: "bc:features", group: "board", text: tr("Turn on in Settings > Features: {list}", { list: feats.map((f) => FEATURES.find((x) => x.id === f)?.name ?? f).join(", ") }) });
  }
  (r.cards ?? []).forEach((raw, i) => {
    const c = asCard(raw);
    const bits = [
      c.bucket && tr("in {bucket}", { bucket: q(c.bucket) }),
      c.checklist?.length && (c.checklist.length === 1 ? tr("1 checklist item") : tr("{n} checklist items", { n: c.checklist.length })),
      c.subtasks?.length && (c.subtasks.length === 1 ? tr("1 sub-task") : tr("{n} sub-tasks", { n: c.subtasks.length })),
    ].filter(Boolean);
    out.push({ key: `c:${i}`, group: "new", text: `${q(String(c.title ?? tr("Untitled")))}${bits.length ? ` (${bits.join(", ")})` : ""}` });
  });
  const scope = Object.values(data.cards).filter((c) => !boardId || c.boardId === boardId);
  (r.updates ?? []).forEach((u, i) => {
    const card = findCard(scope, u);
    if (!card) return out.push({ key: `u:${i}`, group: "problem", text: tr("Can't find the card {name}, so it's skipped", { name: q(String(u.card ?? u.title ?? u.id ?? "?")) }) });
    out.push({ key: `u:${i}`, group: "cards", text: `${q(card.title)}: ${updateWords(u, card).join(", ") || tr("nothing to change")}` });
  });
  return out;
}

function updateWords(u: AiUpdate, card: Card): string[] {
  const w: (string | false | undefined)[] = [];
  if (u.title && u.title !== card.title) w.push(tr("rename to {title}", { title: q(u.title) }));
  if (u.progress && PROG.has(u.progress) && u.progress !== card.progress)
    w.push(u.progress === "completed" ? tr("mark done") : tr("set to {status}", { status: PROGRESS_NAMES()[u.progress] }));
  if (u.board) w.push(tr("move to the board {board}", { board: q(u.board) }) + (u.bucket ? `: ${u.bucket}` : ""));
  else if (u.bucket) w.push(tr("move to {bucket}", { bucket: q(u.bucket) }));
  if (u.archive) w.push(tr("archive"));
  if (u.priority && PRI.has(u.priority)) w.push(tr("priority {p}", { p: priorityMeta(u.priority).name.toLowerCase() }));
  if (u.due !== undefined) w.push(u.due ? tr("due {date}", { date: String(u.due).slice(0, 10) }) : tr("no due date"));
  if (u.description !== undefined) w.push(tr("new description"));
  if (u.appendDescription) w.push(tr("add to the description"));
  if (u.labels) w.push(tr("labels: {list}", { list: u.labels.join(", ") || tr("none") }));
  if (u.addLabels?.length) w.push(tr("add labels: {list}", { list: u.addLabels.join(", ") }));
  if (u.assignees) w.push(tr("assigned: {list}", { list: u.assignees.join(", ") || tr("nobody") }));
  const k = (xs?: unknown[]) => xs?.length ?? 0;
  if (u.checklist) w.push(k(u.checklist) === 1 ? tr("new checklist (1 item)") : tr("new checklist ({n} items)", { n: k(u.checklist) }));
  if (k(u.checkItems)) w.push(k(u.checkItems) === 1 ? tr("tick 1 checklist item") : tr("tick {n} checklist items", { n: k(u.checkItems) }));
  if (k(u.uncheckItems)) w.push(k(u.uncheckItems) === 1 ? tr("untick 1 checklist item") : tr("untick {n} checklist items", { n: k(u.uncheckItems) }));
  if (k(u.removeChecklist)) w.push(k(u.removeChecklist) === 1 ? tr("remove 1 checklist item") : tr("remove {n} checklist items", { n: k(u.removeChecklist) }));
  if (k(u.addChecklist)) w.push(k(u.addChecklist) === 1 ? tr("add 1 checklist item") : tr("add {n} checklist items", { n: k(u.addChecklist) }));
  if (k(u.addSubtasks)) w.push(k(u.addSubtasks) === 1 ? tr("add 1 sub-task") : tr("add {n} sub-tasks", { n: k(u.addSubtasks) }));
  if (u.estimate) w.push(tr("estimate {e}", { e: u.estimate }));
  if (u.note) w.push(tr("add a note"));
  if (u.cover !== undefined) w.push(u.cover ? tr("cover color") : tr("no cover"));
  return w.filter((x): x is string => !!x);
}

const PROGRESS_NAMES = (): Record<Progress, string> => ({
  notStarted: tr("Not started"),
  inProgress: tr("In progress"),
  waiting: tr("Waiting"),
  onHold: tr("On hold"),
  completed: tr("Completed"),
});

/** Only the parts of a reply whose keys (from `describeReply`) are in `keep`. */
export function pickReply(r: AiReply, keep: Set<string>): AiReply {
  const b = r.boardChanges;
  const pick = <T,>(xs: T[] | undefined, prefix: string) => xs?.filter((_, i) => keep.has(`${prefix}${i}`));
  return {
    board: r.board && keep.has("nb") ? r.board : undefined,
    boardChanges: b
      ? {
          title: keep.has("bc:title") ? b.title : undefined,
          description: keep.has("bc:description") ? b.description : undefined,
          addBuckets: pick(b.addBuckets, "bc:ab:"),
          renameBuckets: pick(b.renameBuckets, "bc:rb:"),
          archiveBuckets: pick(b.archiveBuckets, "bc:xb:"),
          bucketOrder: keep.has("bc:order") ? b.bucketOrder : undefined,
          addLabels: pick(b.addLabels, "bc:al:"),
          renameLabels: pick(b.renameLabels, "bc:rl:"),
          removeLabels: pick(b.removeLabels, "bc:xl:"),
          look: keep.has("bc:look") ? b.look : undefined,
          turnOnFeatures: keep.has("bc:features") ? b.turnOnFeatures : undefined,
        }
      : undefined,
    cards: pick(r.cards, "c:"),
    updates: pick(r.updates, "u:"),
  };
}

// ------------------------------------------------------------------ applying a reply

const PRI = new Set(["urgent", "important", "medium", "low"]);
const PROG = new Set(["notStarted", "inProgress", "waiting", "onHold", "completed"]);
const isoOrNull = (s?: string | null) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);

/** Find or create labels by name on a board; returns their ids. */
function labelIds(boardId: ID, names: string[] = []): ID[] {
  const st = useStore.getState();
  const board = st.data.boards[boardId];
  const labels = [...board.labels];
  const ids = names.map((name) => {
    const found = labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (found) return found.id;
    const nl = { id: uid(), name, color: PALETTE[labels.length % PALETTE.length] };
    labels.push(nl);
    return nl.id;
  });
  if (labels.length !== board.labels.length) st.updateBoard(boardId, { labels });
  return ids;
}

function fieldValues(boardId: ID, fields?: AiCard["fields"]): Card["fields"] {
  const board = useStore.getState().data.boards[boardId];
  const out: Card["fields"] = {};
  for (const [name, v] of Object.entries(fields ?? {})) {
    const f = board.fields.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!f) continue;
    if (f.type === "select") out[f.id] = f.options.find((o) => o.label.toLowerCase() === String(v).toLowerCase())?.id ?? null;
    else if (f.type === "number") out[f.id] = Number(v);
    else if (f.type === "checkbox") out[f.id] = !!v;
    else out[f.id] = String(v);
  }
  return out;
}

function cardPatch(boardId: ID, c: AiCard): Partial<Card> {
  const people = boardPeople(useStore.getState().data, boardId);
  return {
    description: c.description ?? "",
    labelIds: labelIds(boardId, c.labels),
    priority: c.priority && PRI.has(c.priority) ? c.priority : "medium",
    progress: c.progress && PROG.has(c.progress) ? c.progress : "notStarted",
    startDate: isoOrNull(c.start),
    dueDate: isoOrNull(c.due),
    assignees: (c.assignees ?? []).filter((a) => people.includes(a)),
    checklist: (c.checklist ?? []).map((i) =>
      typeof i === "string" ? { id: uid(), text: i, done: false } : { id: uid(), text: i.text, done: !!i.done },
    ),
    fields: fieldValues(boardId, c.fields),
    estimate: c.estimate ? parseDuration(c.estimate) : null,
    ...(c.cover && /^#[0-9a-f]{6}$/i.test(c.cover) ? { cover: c.cover } : {}),
  };
}

/** Create a card (and its sub-tasks, linked from its checklist) in a bucket. Returns [id, cards created]. */
function createAiCard(listId: ID, c: AiCard): [ID, number] {
  const st = useStore.getState();
  const boardId = st.data.lists[listId].boardId;
  if (c.bucket) {
    const named = liveLists(boardId).find((l) => l.title.toLowerCase() === String(c.bucket).trim().toLowerCase());
    if (named) listId = named.id;
  }
  const id = st.createCard(listId, String(c.title ?? tr("Untitled")).slice(0, 300), cardPatch(boardId, c));
  let n = 1;
  for (const sub of c.subtasks ?? []) {
    const [subId, m] = createAiCard(listId, { ...sub, bucket: undefined });
    useStore.getState().addToParent(id, subId);
    n += m;
  }
  return [id, n];
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === String(b).trim().toLowerCase();

function applyBoardChanges(boardId: ID, b: AiBoardChanges, res: ApplyResult) {
  const st = () => useStore.getState();
  const board = st().data.boards[boardId];
  const patch: Partial<Board> = {};
  if (b.title?.trim()) patch.title = b.title.trim().slice(0, 200);
  if (b.description !== undefined) patch.description = String(b.description);
  let labels = board.labels;
  for (const l of b.addLabels ?? [])
    if (l?.name && !labels.some((x) => sameName(x.name, l.name))) labels = [...labels, { id: uid(), name: l.name, color: l.color ?? PALETTE[labels.length % PALETTE.length] }];
  for (const l of b.renameLabels ?? []) {
    const found = labels.find((x) => sameName(x.name, l.from));
    if (!found) res.missing.push(l.from);
    else labels = labels.map((x) => (x === found ? { ...x, ...(l.to ? { name: l.to } : {}), ...(l.color ? { color: l.color } : {}) } : x));
  }
  const removed = labels.filter((x) => (b.removeLabels ?? []).some((n) => sameName(x.name, n))).map((x) => x.id);
  if (removed.length) labels = labels.filter((x) => !removed.includes(x.id));
  if (labels !== board.labels) patch.labels = labels;
  const look = b.look;
  if (look) {
    const hex = (v?: string) => (v && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim() : undefined);
    if (hex(look.color)) patch.color = hex(look.color);
    if (look.icon !== undefined) patch.icon = look.icon ? [...String(look.icon)].slice(0, 2).join("") : null;
    if (look.background) {
      const g = String(look.background).match(/gradient\s*(\d)/i);
      if (/^none$/i.test(look.background)) patch.background = { type: "none" };
      else if (g && GRADIENTS[Number(g[1]) - 1]) patch.background = { type: "gradient", value: GRADIENTS[Number(g[1]) - 1] };
      else if (hex(look.background)) patch.background = { type: "color", value: hex(look.background)! };
    }
    const display = { ...board.display, badges: { ...board.display.badges } };
    if (look.columnWidth && ["narrow", "normal", "wide"].includes(look.columnWidth)) display.columnWidth = look.columnWidth;
    if (typeof look.compact === "boolean") display.compact = look.compact;
    if (look.labelStyle === "text" || look.labelStyle === "bar") display.labelStyle = look.labelStyle;
    if (typeof look.aging === "boolean") display.aging = look.aging;
    for (const [k, v] of Object.entries(look.showOnCards ?? {}))
      if (k in display.badges && (v === "off" || v === "icon" || v === "full")) display.badges[k as BadgeKey] = v;
    if (JSON.stringify(display) !== JSON.stringify(board.display)) patch.display = display;
  }
  if (Object.keys(patch).length) st().updateBoard(boardId, patch);
  const on = (b.turnOnFeatures ?? []).filter((f): f is Feature => AI_FEATURES.includes(f as Feature));
  if (on.length) st().updateSettings({ features: { ...st().data.settings.features, ...Object.fromEntries(on.map((f) => [f, true])) } });
  // Cards lose labels that are gone.
  if (removed.length)
    for (const c of Object.values(st().data.cards))
      if (c.boardId === boardId && c.labelIds.some((id) => removed.includes(id))) st().updateCard(c.id, { labelIds: c.labelIds.filter((id) => !removed.includes(id)) });

  for (const name of b.addBuckets ?? []) if (name?.trim() && !liveLists(boardId).some((l) => sameName(l.title, name))) st().createList(boardId, name.trim().slice(0, 200));
  for (const r of b.renameBuckets ?? []) {
    const l = liveLists(boardId).find((x) => sameName(x.title, r.from));
    if (l && r.to?.trim()) st().updateList(l.id, { title: r.to.trim().slice(0, 200) });
    else if (!l) res.missing.push(r.from);
  }
  for (const name of b.archiveBuckets ?? []) {
    const l = liveLists(boardId).find((x) => sameName(x.title, name));
    if (l) st().updateList(l.id, { archived: true });
    else res.missing.push(name);
  }
  if (b.bucketOrder?.length) {
    const lists = liveLists(boardId);
    const rank = (t: string) => {
      const i = b.bucketOrder!.findIndex((n) => sameName(n, t));
      return i < 0 ? b.bucketOrder!.length : i;
    };
    [...lists].sort((x, y) => rank(x.title) - rank(y.title) || x.order - y.order).forEach((l, i) => l.order !== i && st().updateList(l.id, { order: i }));
  }
}

export interface ApplyResult {
  created: number;
  updated: number;
  boardId?: ID;
  missing: string[];
}

export function applyReply(r: AiReply, target: { boardId: ID | null; listId: ID | null }): ApplyResult {
  const st = useStore.getState();
  // "Never let the AI set dates" holds whatever the answer says.
  if (st.data.settings.aiNoDates) r = withoutDates(r);
  const res: ApplyResult = { created: 0, updated: 0, missing: [] };

  if (r.board) {
    const ib: ImportedBoard = {
      source: "Trello", // only used for the label; importBoard ignores it
      title: r.board.title || tr("New board"),
      labels: (r.board.labels ?? []).map((l, i) => ({ name: l.name, color: l.color ?? PALETTE[i % PALETTE.length] })),
      people: [],
      lists: r.board.buckets.map((b) => ({ name: b.title, cards: [] })),
      warnings: [],
    };
    const boardId = st.importBoard(ib, { addPeople: false });
    const lists = liveLists(boardId);
    r.board.buckets.forEach((b, i) => {
      for (const c of b.cards ?? []) res.created += createAiCard(lists[i].id, c)[1];
    });
    if (r.board.description) useStore.getState().updateBoard(boardId, { description: String(r.board.description) });
    res.boardId = boardId;
  }

  if (r.boardChanges && target.boardId) applyBoardChanges(target.boardId, r.boardChanges, res);

  if (r.cards?.length) {
    const listId = target.listId ?? (target.boardId ? liveLists(target.boardId)[0]?.id : undefined);
    if (!listId) throw new Error(tr("Pick a bucket for the new cards."));
    for (const c of r.cards) res.created += createAiCard(listId, asCard(c))[1];
  }

  if (r.updates?.length) {
    const scope = Object.values(useStore.getState().data.cards).filter((c) => !target.boardId || c.boardId === target.boardId);
    for (const u of r.updates) {
      const card = findCard(scope, u);
      if (!card) {
        res.missing.push(String(u.id ?? u.card ?? u.title ?? "?"));
        continue;
      }
      const cur = useStore.getState().data.cards[card.id];
      const patch: Partial<Card> = {};
      if (u.title) patch.title = u.title;
      if (u.description !== undefined) patch.description = u.description;
      if (u.appendDescription) patch.description = `${cur.description.trim()}\n\n${u.appendDescription}`.trim();
      if (u.progress && PROG.has(u.progress)) patch.progress = u.progress;
      if (u.priority && PRI.has(u.priority)) patch.priority = u.priority;
      if (u.due !== undefined) patch.dueDate = isoOrNull(u.due);
      if (u.labels) patch.labelIds = labelIds(cur.boardId, u.labels);
      if (u.addLabels) patch.labelIds = [...new Set([...(patch.labelIds ?? cur.labelIds), ...labelIds(cur.boardId, u.addLabels)])];
      if (u.assignees) patch.assignees = u.assignees.filter((a) => boardPeople(st.data, cur.boardId).includes(a));
      if (u.note) patch.comments = [{ id: uid(), text: u.note, createdAt: Date.now() }, ...cur.comments];
      let checklist = cur.checklist;
      const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
      if (u.checklist)
        checklist = u.checklist.map((i) => {
          const text = typeof i === "string" ? i : i.text;
          const done = typeof i === "string" ? undefined : i.done;
          // Items that stay keep their id (and a link to a sub-task card, if they had one).
          const old = cur.checklist.find((x) => same(x.text, text));
          return old ? { ...old, ...(done !== undefined ? { done: !!done } : {}) } : { id: uid(), text, done: !!done };
        });
      if (u.removeChecklist?.length) checklist = checklist.filter((i) => !u.removeChecklist!.some((t) => same(i.text, t)));
      if (u.checkItems?.length || u.uncheckItems?.length)
        checklist = checklist.map((i) =>
          !i.cardId && u.checkItems?.some((t) => same(i.text, t)) ? { ...i, done: true } : !i.cardId && u.uncheckItems?.some((t) => same(i.text, t)) ? { ...i, done: false } : i,
        );
      if (u.addChecklist?.length) checklist = [...checklist, ...u.addChecklist.map((text) => ({ id: uid(), text, done: false }))];
      if (checklist !== cur.checklist) patch.checklist = checklist;
      if (u.estimate) patch.estimate = parseDuration(u.estimate);
      const toBoard = u.board
        ? Object.values(st.data.boards).find((b) => !b.archived && b.id !== cur.boardId && b.title.trim().toLowerCase() === u.board!.trim().toLowerCase())
        : undefined;
      if (u.bucket && !toBoard) {
        const l = liveLists(cur.boardId).find((x) => x.title.toLowerCase() === u.bucket!.toLowerCase());
        if (l) patch.listId = l.id;
      }
      if (u.archive === true) patch.archived = true;
      if (u.cover === null) patch.cover = null;
      else if (u.cover && /^#[0-9a-f]{6}$/i.test(u.cover)) patch.cover = u.cover;
      // Linked sub-task items tick their card, the same as clicking them.
      const linked = u.checkItems?.length
        ? cur.checklist.filter((i) => i.cardId && !i.done && u.checkItems!.some((t) => same(i.text, t) || same(st.data.cards[i.cardId!]?.title ?? "", t)))
        : [];
      useStore.getState().updateCard(card.id, patch);
      for (const i of linked) useStore.getState().toggleChecklistItem(card.id, i.id);
      if (toBoard) {
        const lists = liveLists(toBoard.id);
        const l = (u.bucket && lists.find((x) => x.title.toLowerCase() === u.bucket!.toLowerCase())) || lists[0];
        if (l) useStore.getState().moveCardToBoard(card.id, toBoard.id, l.id);
        else res.missing.push(`${u.board}`);
      }
      for (const sub of u.addSubtasks ?? []) {
        const [subId, n] = createAiCard(useStore.getState().data.cards[card.id].listId, sub);
        useStore.getState().addToParent(card.id, subId);
        res.created += n;
      }
      res.updated++;
    }
  }
  return res;
}

/** The card an update is about: by id, else by its current title (when exactly one card has it). */
function findCard(scope: Card[], u: AiUpdate): Card | undefined {
  const id = String(u.id ?? "").replace(/^#/, "").toLowerCase().slice(0, 8);
  const byId = id ? scope.find((c) => shortId(c.id) === id) : undefined;
  if (byId) return byId;
  for (const name of [u.card, u.title]) {
    if (!name) continue;
    const hits = scope.filter((c) => !c.archived && c.title.trim().toLowerCase() === String(name).trim().toLowerCase());
    if (hits.length === 1) return hits[0];
  }
  return undefined;
}

/** One-click work order for a set of cards (used by "Copy work order"). */
export function workOrder(boardId: ID, cards: Card[], scope: string): string {
  return promptDelegate(boardId, cards.filter((c) => c.progress !== "completed" && !c.archived), "workorder", "", scope);
}
