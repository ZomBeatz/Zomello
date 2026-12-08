import { addDays } from "date-fns";
import type { AppData, Board, Card, ID, List } from "./types";
import { toISO, uid } from "./utils";
import { tr } from "./i18n";

/** The online demo (GitHub Pages): built with VITE_DEMO=1. Everything stays in the visitor's browser. */
export const isDemo = import.meta.env.VITE_DEMO === "1";

type Make = {
  newBoard: (title: string, color: string, order: number) => Board;
  newList: (boardId: ID, title: string, order: number) => List;
  newCard: (boardId: ID, listId: ID, title: string, order: number, extra?: Partial<Card>) => Card;
};

type CardSpec = {
  labels?: string[];
  who?: string[];
  priority?: Card["priority"];
  progress?: Card["progress"];
  start?: number;
  due?: number;
  checklist?: [string, boolean][];
  cover?: string;
  description?: string;
};

/** Example boards for the demo: work, home, school and personal, on top of the Getting started board. */
export function demoData(sample: AppData, make: Make): AppData {
  const data: AppData = {
    ...sample,
    boards: { ...sample.boards },
    lists: { ...sample.lists },
    cards: { ...sample.cards },
    settings: { ...sample.settings, me: tr("Alex"), people: [tr("Alex"), tr("Maya"), tr("Jordan"), tr("Sam")], sections: [tr("Work"), "Home", tr("School"), tr("Personal")] },
  };
  const day = (n: number) => toISO(addDays(new Date(), n));
  let order = 0;

  function board(title: string, icon: string, color: string, category: string, labels: Record<string, string>, gradient?: string) {
    const b = make.newBoard(title, color, Object.keys(data.boards).length);
    b.icon = icon;
    b.category = category;
    b.labels = Object.entries(labels).map(([name, c]) => ({ id: uid(), name: tr(name), color: c }));
    if (gradient) b.background = { type: "gradient", value: gradient };
    data.boards[b.id] = b;
    return b;
  }
  function list(b: Board, title: string) {
    const l = make.newList(b.id, title, Object.values(data.lists).filter((x) => x.boardId === b.id).length);
    data.lists[l.id] = l;
    return l;
  }
  function card(b: Board, l: List, title: string, x: CardSpec = {}) {
    const c = make.newCard(b.id, l.id, title, order++, {
      description: x.description ?? "",
      labelIds: (x.labels ?? []).map((n) => b.labels.find((q) => q.name === n)!.id),
      assignees: x.who ?? [],
      priority: x.priority ?? "medium",
      progress: x.progress ?? "notStarted",
      startDate: x.start === undefined ? null : day(x.start),
      dueDate: x.due === undefined ? null : day(x.due),
      checklist: (x.checklist ?? []).map(([text, done]) => ({ id: uid(), text, done })),
      cover: x.cover ?? null,
      completedAt: x.progress === "completed" ? Date.now() : null,
    });
    data.cards[c.id] = c;
  }

  const w = board(tr("Website Launch"), "🚀", "#2580c3", tr("Work"),
    { Design: "#a855f7", Content: "#ec6a3f", Dev: "#0ea5e9", Urgent: "#ef4444", Idea: "#eab308" },
    "linear-gradient(160deg, #0b1020 0%, #1e3a8a 60%, #2580c3 100%)");
  w.starred = true;
  const w1 = list(w, tr("Ideas")), w2 = list(w, tr("In progress")), w3 = list(w, tr("Review")), w4 = list(w, tr("Launch"));
  card(w, w1, tr("Customer stories page"), { labels: [tr("Content"), tr("Idea")], who: [tr("Maya")] });
  card(w, w1, tr("Live chat on the pricing page"), { labels: [tr("Dev"), tr("Idea")], priority: "low" });
  card(w, w1, tr("New product photos"), { labels: [tr("Design")], who: [tr("Jordan")], cover: "#0ea5e9" });
  card(w, w2, tr("Homepage redesign"), { labels: [tr("Design")], who: [tr("Alex")], progress: "inProgress", start: -3, due: 2,
    checklist: [[tr("Wireframes"), true], [tr("Hero section"), true], [tr("Mobile layout"), false], [tr("Final colors"), false]] });
  card(w, w2, tr("Write the About page"), { labels: [tr("Content")], who: [tr("Sam")], progress: "inProgress", start: 1, due: 5 });
  card(w, w2, tr("Fix contact form emails"), { labels: [tr("Dev"), tr("Urgent")], priority: "urgent", due: -1, who: [tr("Alex")] });
  card(w, w3, tr("Pricing page copy"), { labels: [tr("Content")], who: [tr("Maya")], progress: "inProgress", start: 4, due: 8,
    checklist: [[tr("Draft"), true], [tr("Team review"), true], [tr("Legal check"), false]] });
  card(w, w3, tr("Accessibility check"), { labels: [tr("Dev")], priority: "important", start: 10, due: 12 });
  card(w, w4, tr("Launch announcement"), { labels: [tr("Content")], who: [tr("Jordan")], cover: "#ec6a3f", start: 6, due: 14,
    checklist: [[tr("Email newsletter"), true], [tr("Social posts"), false], [tr("Blog post"), false]] });
  card(w, w4, tr("Go-live day"), { labels: [tr("Dev")], who: [tr("Jordan"), tr("Alex")], priority: "important", start: 18, due: 20 });
  card(w, w4, tr("Set up analytics"), { labels: [tr("Dev")], who: [tr("Maya")], start: 13, due: 16 });
  card(w, w4, tr("Pick a launch date"), { labels: [tr("Content")], progress: "completed" });
  card(w, w2, tr("Team check-in"), { labels: [tr("Content")], who: [tr("Alex"), tr("Maya")], due: 0 });
  card(w, w3, tr("Client review call"), { labels: [tr("Design")], who: [tr("Alex")], priority: "important", due: 1 });

  const t = board(tr("Trip to Japan"), "✈️", "#ec6a3f", tr("Personal"), { Booking: "#ec6a3f", Packing: "#0ea5e9", Ideas: "#eab308" });
  const t1 = list(t, tr("To book")), t2 = list(t, tr("Booked")), t3 = list(t, tr("Packing"));
  card(t, t1, tr("Ryokan in Kyoto"), { labels: [tr("Booking")], due: 3, who: [tr("Alex")] });
  card(t, t1, tr("Rail passes"), { labels: [tr("Booking")], due: 6 });
  card(t, t2, tr("Flights"), { labels: [tr("Booking")], progress: "completed" });
  card(t, t3, tr("Packing list"), { labels: [tr("Packing")], due: 25, checklist: [[tr("Adapters"), false], [tr("Rain jacket"), false]] });

  const f = board(tr("Fitness Goals"), "🎯", "#be185d", tr("Personal"), { Goal: "#a855f7" });
  card(f, list(f, tr("This month")), tr("Run a 5K"), { labels: [tr("Goal")], due: 14, progress: "inProgress", who: [tr("Alex")] });

  const s = board(tr("Semester Plan"), "📚", "#6366f1", tr("School"), { Essay: "#a855f7", Exam: "#ef4444", Reading: "#0ea5e9" });
  const s1 = list(s, tr("This week")), s2 = list(s, tr("Later"));
  card(s, s1, tr("History essay draft"), { labels: [tr("Essay")], due: 1, progress: "inProgress", who: [tr("Alex")] });
  card(s, s1, tr("Biology quiz"), { labels: [tr("Exam")], due: 3 });
  card(s, s2, tr("Read chapters 4 to 6"), { labels: [tr("Reading")], due: 9 });

  const h = board(tr("Home Projects"), "🏠", "#22c55e", "Home",
    { Garden: "#22c55e", Repair: "#ec6a3f", Shopping: "#0ea5e9", Urgent: "#ef4444" },
    "linear-gradient(135deg, #0f766e 0%, #22c55e 100%)");
  const h1 = list(h, tr("To do")), h2 = list(h, tr("Doing")), h3 = list(h, tr("Done"));
  card(h, h1, tr("Fix the fence gate"), { labels: [tr("Repair")], due: 4, who: [tr("Sam")] });
  card(h, h1, tr("New shelves for the garage"), { labels: [tr("Shopping")], priority: "low", who: [tr("Alex")],
    checklist: [[tr("Measure the wall"), true], [tr("Pick shelves"), false], [tr("Order brackets"), false]] });
  card(h, h1, tr("Plant fall bulbs"), { labels: [tr("Garden")], due: 6, checklist: [[tr("Tulips"), false], [tr("Daffodils"), false]] });
  card(h, h2, tr("Paint the spare room"), { labels: [tr("Repair")], progress: "inProgress", start: -2, due: 3, who: [tr("Alex"), tr("Sam")] });
  card(h, h3, tr("Clean the gutters"), { labels: [tr("Repair")], progress: "completed" });

  const m = board(tr("Meals & Groceries"), "🌱", "#0f766e", "Home", { Weekly: "#22c55e" });
  const m1 = list(m, tr("This week"));
  card(m, m1, tr("Grocery run"), { labels: [tr("Weekly")], due: 1, checklist: [[tr("Milk"), false], [tr("Eggs"), false], [tr("Coffee"), true]] });
  card(m, m1, tr("Meal prep Sunday"), { labels: [tr("Weekly")], due: 2 });

  // A few cards with everything filled in, so opening one shows what a card can hold.
  const find = (t: string) => Object.values(data.cards).find((c) => c.title === t)!;
  const hp = find(tr("Homepage redesign"));
  const about = find(tr("Write the About page"));
  const live = find(tr("Go-live day"));
  const now = Date.now();
  hp.description = tr("New hero, a clearer pricing teaser and a faster mobile layout.\n\n- Keep the brand colors\n- **Must** pass the accessibility check");
  hp.comments = [
    { id: uid(), text: tr("Mobile layout drafts are in the shared folder."), createdAt: now - 5 * 3600e3 },
    { id: uid(), text: tr("Kickoff with Maya and Jordan went well."), createdAt: now - 50 * 3600e3 },
  ];
  hp.time = [
    { id: uid(), start: now - 26 * 3600e3, end: now - 24.5 * 3600e3 },
    { id: uid(), start: now - 4 * 3600e3, end: now - 2.8 * 3600e3 },
  ];
  hp.estimate = 360;
  hp.links = [{ cardId: about.id, type: "relates" }, { cardId: live.id, type: "blocks" }];
  live.links = [{ cardId: hp.id, type: "blockedBy" }];
  about.links = [{ cardId: hp.id, type: "relates" }];
  // Times show these at their hours in the calendar's Week and Day views; one is picked for My Day.
  Object.assign(find(tr("Team check-in")), { startTime: "10:00", dueTime: "10:30" });
  Object.assign(find(tr("Client review call")), { startTime: "14:00", dueTime: "15:00" });
  Object.assign(find(tr("Fix contact form emails")), { myDay: day(0) });
  const small = { id: uid(), label: tr("Small"), color: "#22c55e" };
  const big = { id: uid(), label: tr("Big"), color: "#ef4444" };
  w.fields = [
    { id: uid(), name: tr("Client"), type: "text", options: [], showOnCard: false },
    { id: uid(), name: tr("Size"), type: "select", options: [small, big], showOnCard: true },
  ];
  hp.fields = { [w.fields[0].id]: tr("Acme Co."), [w.fields[1].id]: big.id };
  about.fields = { [w.fields[1].id]: small.id };

  return data;
}

/** Start the demo over: drop this browser's copy and reload. */
export function resetDemo() {
  try {
    localStorage.removeItem("zomello-data");
  } catch {
    /* storage blocked: a reload still shows the demo boards */
  }
  location.reload();
}
