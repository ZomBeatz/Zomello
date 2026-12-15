import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The store runs in the browser; give it the few browser pieces it touches when it loads.
const mem = new Map<string, string>();
Object.assign(globalThis, {
  window: Object.assign(globalThis, { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) }),
  document: { addEventListener() {}, visibilityState: "visible", querySelector: () => null },
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) },
  location: { hash: "", search: "", href: "http://localhost/" },
});
// Copying needs a real page; here it only has to not fail.
vi.mock("./clipboard", () => ({ copyText: async () => {} }));

let useStore: typeof import("./store").useStore;
let ai: typeof import("./ai");
let clip: typeof import("./cardClipboard");
beforeAll(async () => {
  ({ useStore } = await import("./store"));
  ai = await import("./ai");
  clip = await import("./cardClipboard");
});
beforeEach(() => useStore.setState({ loaded: true, selected: [] }));

const st = () => useStore.getState();
const card = (id: string) => st().data.cards[id];
function board(title: string) {
  const id = st().createBoard(title, undefined, "basic"); // To do, In progress, Done
  const lists = Object.values(st().data.lists).filter((l) => l.boardId === id).sort((a, b) => a.order - b.order);
  return { id, todo: lists[0].id, doing: lists[1].id, done: lists[2].id };
}

describe("Ask AI prompts", () => {
  it("give every card's id and accept new cards and changes in one answer", () => {
    const b = board("Website");
    const c = st().createCard(b.todo, "List on AlternativeTo");
    const text = ai.buildPrompt({ task: "add", boardId: b.id, cards: [card(c)], request: "Add a card for Bing", scope: "Website", options: { noDates: true } });
    expect(text).toContain(`id: ${ai.shortId(c)}`);
    expect(text).toContain('"cards": [ Card, ... ], "updates": [ Update, ... ]');
    expect(text).toContain("Don't set start or due dates.");
    expect(text).not.toContain("fix the bug");
  });
});

describe("applying an AI answer", () => {
  it("adds cards to named buckets and finishes, moves and tidies existing ones", () => {
    const b = board("Plan");
    const other = board("Later");
    const done = st().createCard(b.todo, "Sign up", { checklist: [{ id: "i1", text: "Make account", done: false }, { id: "i2", text: "Old step", done: false }] });
    const moving = st().createCard(b.todo, "Trademark");
    const reply = ai.parseReply(
      '```json\n' +
        JSON.stringify({
          cards: [{ title: "Bing Webmaster Tools", bucket: "In progress" }, { title: "No bucket given" }],
          updates: [
            { id: ai.shortId(done), progress: "completed", bucket: "Done", checkItems: ["make account"], removeChecklist: ["Old step"] },
            // A wrong id still finds the card by its title.
            { id: "zzzzzzzz", card: "Trademark", board: "Later", bucket: "Done" },
          ],
        }) +
        "\n```",
    );
    const res = ai.applyReply(reply, { boardId: b.id, listId: null });
    expect(res).toMatchObject({ created: 2, updated: 2, missing: [] });
    const made = Object.values(st().data.cards).filter((c) => c.boardId === b.id);
    expect(made.find((c) => c.title === "Bing Webmaster Tools")?.listId).toBe(b.doing);
    expect(made.find((c) => c.title === "No bucket given")?.listId).toBe(b.todo);
    expect(card(done)).toMatchObject({ progress: "completed", listId: b.done });
    expect(card(done).checklist).toEqual([{ id: "i1", text: "Make account", done: true }]);
    expect(card(moving)).toMatchObject({ boardId: other.id, listId: other.done });
  });

  it("replaces a checklist, keeping the items that stay", () => {
    const b = board("Tidy");
    const c = st().createCard(b.todo, "Topics", { checklist: [{ id: "keep", text: "Website field", done: true }, { id: "x", text: "Old topics", done: false }] });
    ai.applyReply({ updates: [{ id: ai.shortId(c), checklist: ["Website field", "New topics"] }] }, { boardId: b.id, listId: null });
    expect(card(c).checklist.map((i) => [i.text, i.done])).toEqual([["Website field", true], ["New topics", false]]);
    expect(card(c).checklist[0].id).toBe("keep");
  });
});

describe("full control of a board", () => {
  it("changes buckets, labels and looks, turns on features, and lists every change", () => {
    const b = board("Messy");
    st().updateBoard(b.id, { labels: [{ id: "old", name: "Old", color: "#000000" }] });
    const c = st().createCard(b.todo, "Card", { labelIds: ["old"] });
    st().updateSettings({ features: { ...st().data.settings.features, looks: false } });
    const r = {
      boardChanges: {
        title: "Tidy",
        addBuckets: ["Later"],
        renameBuckets: [{ from: "To do", to: "This week" }],
        bucketOrder: ["Later", "This week", "In progress", "Done"],
        addLabels: [{ name: "Website", color: "#0ea5e9" }],
        removeLabels: ["Old"],
        look: { icon: "🚀", background: "gradient 2", compact: true, showOnCards: { dates: "off" as const } },
        turnOnFeatures: ["looks", "chat"],
      },
      updates: [{ id: ai.shortId(c), cover: "#ff0000", bucket: "Later" }],
    };
    const changes = ai.describeReply(r, b.id);
    expect(changes.filter((x) => x.group === "board")).toHaveLength(8);
    ai.applyReply(ai.pickReply(r, new Set(changes.map((x) => x.key))), { boardId: b.id, listId: null });
    const now = st().data.boards[b.id];
    expect(now.title).toBe("Tidy");
    expect(now.labels.map((l) => l.name)).toEqual(["Website"]);
    expect(now).toMatchObject({ icon: "🚀", background: { type: "gradient" }, display: { compact: true, badges: { dates: "off" } } });
    const lists = Object.values(st().data.lists).filter((l) => l.boardId === b.id && !l.archived).sort((x, y) => x.order - y.order);
    expect(lists.map((l) => l.title)).toEqual(["Later", "This week", "In progress", "Done"]);
    expect(card(c)).toMatchObject({ labelIds: [], cover: "#ff0000", listId: lists[0].id });
    // Only the feature groups the AI may touch.
    expect(st().data.settings.features?.looks).toBe(true);
  });

  it("applies only the changes left ticked", () => {
    const b = board("Pick");
    const r = { cards: [{ title: "Keep" }, { title: "Skip" }], boardChanges: { title: "Nope" } };
    ai.applyReply(ai.pickReply(r, new Set(["c:0"])), { boardId: b.id, listId: b.todo });
    const titles = Object.values(st().data.cards).filter((c) => c.boardId === b.id).map((c) => c.title);
    expect(titles).toEqual(["Keep"]);
    expect(st().data.boards[b.id].title).toBe("Pick");
  });

  it("never sets dates when that's turned off, whatever the answer says", () => {
    const b = board("No dates");
    const c = st().createCard(b.todo, "Undated");
    st().updateSettings({ aiNoDates: true });
    ai.applyReply({ cards: [{ title: "New", due: "2027-01-01", start: "2026-12-30", subtasks: [{ title: "Sub", due: "2027-01-02" }] }], updates: [{ id: ai.shortId(c), due: "2027-01-05" }] }, { boardId: b.id, listId: b.todo });
    expect(Object.values(st().data.cards).filter((x) => x.boardId === b.id).every((x) => !x.dueDate && !x.startDate)).toBe(true);
    st().updateSettings({ aiNoDates: undefined });
  });
});

describe("copying and moving cards between boards", () => {
  it("copies keep their title on another board, and the originals stay", () => {
    const a = board("A");
    const b = board("B");
    const c = st().createCard(a.todo, "Shared card");
    const [copy] = clip.copyCardsTo([c], b.id, b.doing);
    expect(card(copy)).toMatchObject({ title: "Shared card", boardId: b.id, listId: b.doing });
    expect(card(c).boardId).toBe(a.id);
  });

  it("pastes the real cards back when the copied text is pasted, and a cut moves them once", () => {
    const a = board("From");
    const b = board("To");
    const c = st().createCard(a.todo, "Cut me");
    useStore.setState({ selected: [c] });
    expect(clip.copyPicked(null, true)).toBe(true);
    const text = ai.exportMarkdown(a.id, [card(c)], { heading: "Cut me", notes: false });
    expect(clip.pasteHeld(text, b.todo)).toBe(1);
    expect(card(c)).toMatchObject({ boardId: b.id, listId: b.todo });
    // The second paste makes a copy instead.
    expect(clip.pasteHeld(text, b.doing)).toBe(1);
    expect(Object.values(st().data.cards).filter((x) => x.title.startsWith("Cut me"))).toHaveLength(2);
    expect(clip.pasteHeld("something else", b.todo)).toBeNull();
  });
});

describe("new board brief", () => {
  it("turns the answers into lines for the AI", async () => {
    const { promptNewBoard, briefLines } = await import("./ai");
    expect(briefLines({})).toEqual([]);
    const p = promptNewBoard("Move house", { noDates: true }, { buckets: "phases", detail: "checklists", who: "group", when: "by March", noLabels: true });
    expect(p).toContain("## Details");
    expect(p).toContain("Buckets: phases or weeks");
    expect(p).toContain("checklist of steps");
    expect(p).toContain("family or group");
    expect(p).toContain("Timeframe: by March. Use it to put the work in order, but don't set dates.");
    expect(p).toContain("Don't add labels.");
    expect(p).not.toContain("e.g. a workflow like");
    expect(promptNewBoard("Move house")).not.toContain("## Details");
  });
});
