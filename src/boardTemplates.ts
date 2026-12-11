import type { ImportedBoard } from "./importers";
import type { AppData, Board, BoardTemplate, ID, List, TemplateRules } from "./types";
import { byOrder } from "./utils";
import { tr } from "./i18n";

export type { BoardTemplate };

/** Ready-made boards to start from (Home > Start from a template). Plain starting points: rename, add, delete freely. */

const L = { green: "#22c55e", blue: "#0ea5e9", orange: "#ec6a3f", purple: "#a855f7", red: "#ef4444", yellow: "#eab308" };

export const BOARD_TEMPLATES: BoardTemplate[] = [
  {
    id: "shopping",
    name: tr("Shopping list"),
    icon: "🛒",
    color: "#16a34a",
    about: tr("What to buy, by store. Tick things off as they go in the cart."),
    badges: { checklist: "full", description: "off" },
    labels: [{ name: tr("Groceries"), color: L.green }, { name: tr("Household"), color: L.blue }, { name: tr("Pharmacy"), color: L.red }],
    lists: [
      { name: tr("Grocery store"), cards: [{ title: tr("Milk"), labels: [tr("Groceries")] }, { title: tr("Bread"), labels: [tr("Groceries")] }, { title: tr("Fruit and vegetables"), labels: [tr("Groceries")], checklist: [tr("Apples"), tr("Bananas"), tr("Salad")] }] },
      { name: tr("Other stores"), cards: [{ title: tr("Paper towels"), labels: [tr("Household")] }, { title: tr("Toothpaste"), labels: [tr("Pharmacy")] }] },
      { name: tr("Maybe"), cards: [] },
      { name: tr("In the cart"), cards: [] },
    ],
  },
  {
    id: "week",
    name: tr("Weekly plan"),
    icon: "🗓️",
    color: "#2580c3",
    about: tr("This week at a glance: what's on, what's next, what's done."),
    badges: { checklist: "full", dates: "full" },
    labels: [{ name: tr("Work"), color: L.blue }, { name: "Home", color: L.green }, { name: tr("Errand"), color: L.orange }],
    lists: [
      { name: tr("This week"), cards: [{ title: tr("Plan the week (10 minutes on Sunday)"), checklist: [tr("Look at the calendar"), tr("Pick the 3 most important things"), tr("Move the rest to Later")] }] },
      { name: tr("Today"), cards: [] },
      { name: tr("Waiting on someone"), cards: [] },
      { name: tr("Later"), cards: [] },
      { name: tr("Done"), cards: [] },
    ],
  },
  {
    id: "move",
    name: tr("Moving house"),
    icon: "📦",
    color: "#ec6a3f",
    about: tr("Everything for a move, from booking the van to updating your address."),
    badges: { checklist: "full", dates: "full" },
    labels: [{ name: tr("Book"), color: L.orange }, { name: tr("Pack"), color: L.blue }, { name: tr("Admin"), color: L.purple }],
    lists: [
      {
        name: tr("Before"),
        cards: [
          { title: tr("Book movers or a van"), labels: [tr("Book")] },
          { title: tr("Get boxes and tape"), labels: [tr("Pack")], checklist: [tr("Boxes"), tr("Tape"), tr("Markers"), tr("Bubble wrap")] },
          { title: tr("Change of address"), labels: [tr("Admin")], checklist: [tr("Post office"), tr("Bank"), tr("Work"), tr("Doctor"), tr("Subscriptions")] },
          { title: tr("Set up internet at the new place"), labels: [tr("Book")] },
        ],
      },
      { name: tr("Packing"), cards: [{ title: tr("Kitchen"), labels: [tr("Pack")] }, { title: tr("Bedroom"), labels: [tr("Pack")] }, { title: tr("Living room"), labels: [tr("Pack")] }, { title: tr("Bathroom"), labels: [tr("Pack")] }] },
      { name: tr("Moving day"), cards: [{ title: tr("Essentials box"), checklist: [tr("Chargers"), tr("Toiletries"), tr("Snacks"), tr("Tools"), tr("Bedding")] }, { title: tr("Meter readings"), labels: [tr("Admin")] }] },
      { name: tr("After"), cards: [{ title: tr("Unpack the kitchen first") }, { title: tr("Register to vote at the new address"), labels: [tr("Admin")] }] },
      { name: tr("Done"), cards: [] },
    ],
  },
  {
    id: "school",
    name: tr("School term"),
    icon: "📚",
    color: "#6366f1",
    about: tr("Assignments, exams and reading for one term or semester."),
    badges: { dates: "full", checklist: "full" },
    labels: [{ name: tr("Assignment"), color: L.purple }, { name: tr("Exam"), color: L.red }, { name: tr("Reading"), color: L.blue }],
    lists: [
      { name: tr("To do"), cards: [{ title: tr("Add every due date from the syllabus"), checklist: [tr("Class 1"), tr("Class 2"), tr("Class 3")] }] },
      { name: tr("This week"), cards: [] },
      { name: tr("Working on it"), cards: [] },
      { name: tr("Handed in"), cards: [] },
    ],
  },
  {
    id: "trip",
    name: tr("Trip planner"),
    icon: "✈️",
    color: "#0ea5e9",
    about: tr("Bookings, plans and a packing list for a trip."),
    badges: { checklist: "full", dates: "full" },
    labels: [{ name: tr("Booking"), color: L.orange }, { name: tr("Idea"), color: L.yellow }, { name: tr("Packing"), color: L.blue }],
    lists: [
      { name: tr("Ideas"), cards: [{ title: tr("Places to see"), labels: [tr("Idea")] }, { title: tr("Places to eat"), labels: [tr("Idea")] }] },
      { name: tr("To book"), cards: [{ title: tr("Travel there and back"), labels: [tr("Booking")] }, { title: tr("Where to stay"), labels: [tr("Booking")] }] },
      { name: tr("Booked"), cards: [] },
      {
        name: tr("Packing"),
        cards: [{ title: tr("Packing list"), labels: [tr("Packing")], checklist: [tr("Passport or ID"), tr("Chargers and adapters"), tr("Medicine"), tr("Clothes"), tr("Toiletries")] }],
      },
    ],
  },
  {
    id: "project",
    name: tr("Project"),
    icon: "🚀",
    color: "#2580c3",
    about: tr("A simple flow for any project: ideas, to do, doing, review, done."),
    labels: [{ name: tr("Urgent"), color: L.red }, { name: tr("Idea"), color: L.yellow }, { name: tr("Blocked"), color: L.orange }],
    lists: [
      { name: tr("Ideas"), cards: [] },
      { name: tr("To do"), cards: [{ title: tr("Write down the goal in one sentence") }, { title: tr("List the first 5 steps") }] },
      { name: tr("Doing"), cards: [] },
      { name: tr("Review"), cards: [] },
      { name: tr("Done"), cards: [] },
    ],
  },
  {
    id: "chores",
    name: tr("Household chores"),
    icon: "🏠",
    color: "#22c55e",
    about: tr("Daily, weekly and monthly chores (open a card and set Repeat to make it come back)."),
    badges: { checklist: "full" },
    labels: [{ name: tr("Daily"), color: L.green }, { name: tr("Weekly"), color: L.blue }, { name: tr("Monthly"), color: L.purple }],
    lists: [
      { name: tr("Daily"), cards: [{ title: tr("Dishes"), labels: [tr("Daily")] }, { title: tr("Tidy up for 10 minutes"), labels: [tr("Daily")] }] },
      { name: tr("Weekly"), cards: [{ title: tr("Laundry"), labels: [tr("Weekly")] }, { title: tr("Vacuum"), labels: [tr("Weekly")] }, { title: tr("Take out the recycling"), labels: [tr("Weekly")] }, { title: tr("Groceries"), labels: [tr("Weekly")] }] },
      { name: tr("Monthly"), cards: [{ title: tr("Change the bed sheets"), labels: [tr("Monthly")] }, { title: tr("Clean the fridge"), labels: [tr("Monthly")] }] },
      { name: tr("Done"), cards: [] },
    ],
  },
  {
    id: "event",
    name: tr("Event or party"),
    icon: "🎉",
    color: "#a855f7",
    about: tr("Guests, food, supplies and the day itself."),
    badges: { checklist: "full", dates: "full" },
    labels: [{ name: tr("Guests"), color: L.blue }, { name: tr("Food"), color: L.orange }, { name: tr("Buy"), color: L.green }],
    lists: [
      { name: tr("Plan"), cards: [{ title: tr("Pick the date and place") }, { title: tr("Guest list"), labels: [tr("Guests")] }, { title: tr("Send invitations"), labels: [tr("Guests")] }] },
      { name: tr("Food and drinks"), cards: [{ title: tr("Menu"), labels: [tr("Food")] }, { title: tr("Shopping list"), labels: [tr("Buy")] }] },
      { name: tr("On the day"), cards: [{ title: tr("Set up"), checklist: [tr("Tables and chairs"), tr("Decorations"), tr("Music")] }] },
      { name: tr("Done"), cards: [] },
    ],
  },
  {
    id: "jobs",
    name: tr("Job search"),
    icon: "💼",
    color: "#0f766e",
    about: tr("Track applications from first look to offer."),
    labels: [{ name: tr("Remote"), color: L.blue }, { name: tr("Dream job"), color: L.yellow }, { name: tr("Follow up"), color: L.orange }],
    lists: [
      { name: tr("Interested"), cards: [{ title: tr("Update my resume") }] },
      { name: tr("Applied"), cards: [] },
      { name: tr("Interviewing"), cards: [] },
      { name: tr("Offer"), cards: [] },
      { name: tr("Not this time"), cards: [] },
    ],
  },
];

/**
 * What a new board starts with (Home > Start with): blank, with one To do bucket (always the default),
 * the three buckets To do, In progress, Done, or one of the templates (built-in or your own) by id.
 */
export const BLANK_START = "blank";
export const BASIC_START = "basic";
export const QUICK_STARTS = ["shopping", "week", "project", "chores"];

/** A template as a board to add (see the store's importBoard). */
export function templateBoard(t: BoardTemplate): ImportedBoard {
  return {
    source: "Template",
    title: t.name,
    color: t.color,
    labels: t.labels,
    people: [],
    warnings: [],
    lists: t.lists.map((l) => ({
      name: l.name,
      cards: l.cards.map((c) => ({ title: c.title, description: c.description, labels: c.labels, priority: c.priority, checklist: (c.checklist ?? []).map((text) => ({ text, done: false })) })),
    })),
  };
}

/** What Save as template takes besides the buckets and labels (all of it unless said otherwise). */
export interface TemplateParts {
  cards?: boolean;
  rules?: boolean;
  look?: boolean;
}

/** A bucket's rules as a template keeps them: buckets by place, labels by name; people and approvers stay behind. */
function rulesOf(l: List, lists: List[], labelName: (id: ID) => string | undefined): TemplateRules | undefined {
  const place = (id?: ID | null) => {
    const i = id ? lists.findIndex((x) => x.id === id) : -1;
    return i >= 0 ? i : undefined;
  };
  const names = (ids?: ID[]) => {
    const out = (ids ?? []).map(labelName).filter((n): n is string => !!n);
    return out.length ? out : undefined;
  };
  const r: TemplateRules = {
    autoProgress: l.autoProgress ?? undefined,
    newPriority: l.newPriority ?? undefined,
    arriveDueDays: l.arriveDueDays ?? undefined,
    arriveMyDay: l.arriveMyDay || undefined,
    checkedComplete: l.checkedComplete || undefined,
    doneStaysOpen: l.doneStaysOpen || undefined,
    latePriority: l.latePriority ?? undefined,
    archiveAfterDays: l.archiveAfterDays ?? undefined,
    autoAssign: l.autoAssign || undefined,
    wipLimit: l.wipLimit ?? undefined,
    arriveLabels: names(l.arriveLabelIds),
    newLabels: names(l.newLabelIds),
    checkedMoveTo: place(l.checkedMoveTo),
    lateMoveTo: place(l.lateMoveTo),
    doneMoveTo: place(l.doneMoveTo),
  };
  const kept = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)) as TemplateRules;
  return Object.keys(kept).length ? kept : undefined;
}

/** A template bucket's rules on a new board's bucket: places back to buckets, names back to labels. */
export function rulesFrom(r: TemplateRules, lists: List[], board: Board): Partial<List> {
  const { arriveLabels, newLabels, checkedMoveTo, lateMoveTo, doneMoveTo, ...rest } = r;
  const at = (i?: number) => (i === undefined ? null : lists[i]?.id ?? null);
  const ids = (names?: string[]) => {
    const out = (names ?? []).map((n) => board.labels.find((l) => l.name === n)?.id).filter((x): x is ID => !!x);
    return out.length ? out : undefined;
  };
  return { ...rest, arriveLabelIds: ids(arriveLabels), newLabelIds: ids(newLabels), checkedMoveTo: at(checkedMoveTo), lateMoveTo: at(lateMoveTo), doneMoveTo: at(doneMoveTo) };
}

/**
 * One of your boards as a template: its buckets and labels, and (unless left out) its open cards (titles,
 * descriptions, labels, priority and checklist items, unticked), its bucket rules and its look. Dates, people,
 * comments, files and finished cards stay behind.
 */
export function boardAsTemplate(data: AppData, boardId: ID, name: string, parts: TemplateParts = {}): BoardTemplate {
  const { cards = true, rules = true, look = true } = parts;
  const b = data.boards[boardId];
  const lists = Object.values(data.lists)
    .filter((l) => l.boardId === boardId && !l.archived)
    .sort(byOrder);
  const labelName = (id: ID) => b.labels.find((l) => l.id === id)?.name;
  // A picture background is a file on this device; colors and gradients travel.
  const background = b.background?.type === "color" || b.background?.type === "gradient" ? b.background : undefined;
  return {
    id: `mine-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    icon: b.icon ?? "📋",
    color: b.color,
    about: b.description.split("\n")[0].slice(0, 120),
    labels: b.labels.filter((l) => l.name).map(({ name, color }) => ({ name, color })),
    ...(look
      ? {
          badges: b.display?.badges,
          look: {
            ...(background ? { background, backgroundFx: b.backgroundFx } : {}),
            display: b.display,
            ...(b.hiddenSections?.length ? { hiddenSections: b.hiddenSections } : {}),
            ...(b.priorities ? { priorities: b.priorities } : {}),
          },
        }
      : {}),
    lists: lists.map((l) => ({
      name: l.title,
      ...(rules && rulesOf(l, lists, labelName) ? { rules: rulesOf(l, lists, labelName) } : {}),
      cards: Object.values(data.cards)
        .filter((c) => cards && c.listId === l.id && !c.archived && c.progress !== "completed")
        .sort(byOrder)
        .map((c) => ({
          title: c.title,
          ...(c.description ? { description: c.description } : {}),
          ...(c.labelIds.length ? { labels: c.labelIds.map(labelName).filter((n): n is string => !!n) } : {}),
          ...(c.checklist.length ? { checklist: c.checklist.map((i) => i.text) } : {}),
          ...(c.priority !== "medium" ? { priority: c.priority } : {}),
        })),
    })),
    createdAt: Date.now(),
  };
}
