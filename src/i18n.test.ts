import { afterEach, describe, expect, it, vi } from "vitest";
import { applyPack, format, inDeviceLanguage, pickLanguage, plural, readPack, tr } from "./i18n";
import english from "./locales/en.json";
import italian from "./locales/it.json";

// The store runs in the browser; give it the few browser pieces it touches when it loads.
Object.assign(globalThis, {
  window: Object.assign(globalThis, { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) }),
  document: { addEventListener() {}, visibilityState: "visible", querySelector: () => null, documentElement: {} },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  location: { hash: "", search: "", href: "http://localhost/" },
});

// Needs a real page to clean up notes in; not used here.
vi.mock("./components/Markdown", () => ({ copyText: () => {} }));

const file = (texts: Record<string, unknown>, code = "xx") => JSON.stringify({ language: "Test", code, texts });

afterEach(() => {
  applyPack(null);
  vi.resetModules();
});

describe("language packs", () => {
  it("follows the device: exact language, same language, else English", () => {
    const have = ["en", "it", "pt-BR"];
    expect(pickLanguage(["it-CH"], have)).toBe("it");
    expect(pickLanguage(["pt-BR"], have)).toBe("pt-BR");
    expect(pickLanguage(["pt-PT"], have)).toBe("pt-BR");
    expect(pickLanguage(["ja", "it"], have)).toBe("it");
    expect(pickLanguage(["en-GB", "it"], have)).toBe("en");
    expect(pickLanguage(["ja"], have)).toBe("en");
  });

  it("shows English for anything blank or missing", () => {
    applyPack(readPack(file({ Close: "Zu", Open: "" }, "de")).pack);
    expect([tr("Close"), tr("Open"), tr("Help"), tr("constructor")]).toEqual(["Zu", "Open", "Help", "constructor"]);
  });

  it("leaves out texts that lost a placeholder, and anything that isn't text", () => {
    const { pack, broken } = readPack(file({ "Deleted “{title}”": "Gelöscht", "Remove {language}": "{language} entfernen", Help: 5 }, "de"));
    expect(broken).toEqual(["Deleted “{title}”"]);
    expect(pack.texts).toEqual({ "Remove {language}": "{language} entfernen" });
  });

  it("refuses files that aren't language files", () => {
    for (const bad of ["{", "null", "[]", "{}", file({ a: "b" }, ""), file({ a: "b" }, "not a code"), file({ a: "b" }, "en")]) expect(() => readPack(bad)).toThrow();
  });

  it("skips damaged saved languages and still opens", async () => {
    const good = { language: "Deutsch", code: "de", texts: { Close: "Zu" } };
    const saved = (v: string) => vi.spyOn(localStorage, "getItem").mockImplementation((k) => (k === "zomello-language-packs" ? v : "de"));
    for (const [v, want] of [["{oops", "Close"], ["5", "Close"], [JSON.stringify([null, 5, { code: "x!", texts: 5 }, { code: "fr", texts: {} }, good]), "Zu"]]) {
      const spy = saved(v);
      vi.resetModules();
      const i18n = await import("./i18n");
      await i18n.loadLanguage();
      expect(i18n.tr("Close")).toBe(want);
      expect(i18n.languages().every((l) => l.name)).toBe(true);
      spy.mockRestore();
    }
  });

  it("says \"Same as this device\" in the device's language, whatever Zomello is in", async () => {
    const onDevice = async (...languages: string[]) => {
      vi.stubGlobal("navigator", { languages });
      const { text } = await inDeviceLanguage("Same as this device");
      vi.unstubAllGlobals();
      return text;
    };
    for (const pack of [italian, null]) {
      applyPack(pack);
      expect(await onDevice("en-US")).toBe("Same as this device");
      expect(await onDevice("it-IT", "en")).toBe("Come questo dispositivo");
      expect(await onDevice("ja")).toBe("Same as this device");
    }
  });

  it("uses extra plurals when a language has them", () => {
    applyPack(readPack(file({ card: "karta", cards: "kart", "cards|few": "karty", "{n} days": "{n} dni", "In {n} days": "Za {n} dni" }, "pl")).pack);
    expect([1, 2, 5, 22].map((n) => plural(n, "card"))).toEqual(["1 karta", "2 karty", "5 kart", "22 karty"]);
    expect(tr("In {n} days", { n: 3 })).toBe("Za 3 dni");
  });

  it("puts the day first outside English", () => {
    const d = new Date(2026, 11, 4);
    expect(format(d, "MMM d")).toBe("Dec 4");
    applyPack(italian);
    expect(format(d, "MMM d")).toBe("4 Dec");
  });
});

describe("in Italian", () => {
  const load = async () => {
    vi.resetModules();
    (await import("./i18n")).applyPack(italian);
  };

  it("reads an English Planner export", async () => {
    await load();
    const { parsePlannerRows } = await import("./importers");
    const b = parsePlannerRows([["Task Name", "Bucket Name", "Progress", "Due date", "Assigned to"], ["Bins", "Home", "Completed", "12/04/2026", "Sam"]]);
    expect(b.lists[0].cards[0]).toMatchObject({ title: "Bins", progress: "completed", assignees: ["Sam"], dueDate: "2026-12-04" });
  });

  it("copied cards paste back whole", async () => {
    await load();
    const { useStore } = await import("./store");
    const { exportMarkdown } = await import("./ai");
    const { parsePastedCards } = await import("./cardClipboard");
    const st = useStore.getState();
    const boardId = st.createBoard("B", "#000000");
    const list = Object.values(useStore.getState().data.lists).find((l) => l.boardId === boardId)!;
    const id = st.createCard(list.id, "Bins", { progress: "waiting", priority: "urgent", checklist: [{ id: "i", text: "Out", done: true }] });
    const text = exportMarkdown(boardId, [useStore.getState().data.cards[id]]);
    expect(parsePastedCards(text)[0]).toMatchObject({ title: "Bins", progress: "waiting", priority: "urgent", checklist: [{ text: "Out", done: true }] });
  });
});

// Every text different from English, so nothing works by luck ("Home" is also "Home" in Italian).
const madeUp = { language: "Test", code: "xx", texts: Object.fromEntries(Object.keys(english.texts).map((t) => [t, `~${t}`])) };

describe.each([["Italian", italian], ["a made-up language", madeUp]])("starting fresh in %s", (_, pack) => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(["", "1"])("opens with its first boards (demo: %s)", async (demo) => {
    vi.resetModules();
    vi.stubEnv("VITE_DEMO", demo);
    (await import("./i18n")).applyPack(pack);
    const { useStore } = await import("./store");
    await useStore.getState().load();
    expect(useStore.getState().loadError).toBeFalsy();
    expect(Object.keys(useStore.getState().data.boards).length).toBe(demo ? 7 : 1);
  });

  it("board templates keep their labels", async () => {
    vi.resetModules();
    (await import("./i18n")).applyPack(pack);
    const { BOARD_TEMPLATES } = await import("./boardTemplates");
    for (const t of BOARD_TEMPLATES) {
      const names = t.labels.map((l) => l.name);
      const used = t.lists.flatMap((l) => l.cards.flatMap((c) => c.labels ?? []));
      expect(used.filter((n) => !names.includes(n)), t.name).toEqual([]);
    }
  });
});
