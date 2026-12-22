import { useStore } from "./store";
import type { Card, CardSection, Settings, ViewMode } from "./types";
import { tr } from "./i18n";

/**
 * Feature groups people can turn off in Settings > Features, so Zomello can start simple and grow.
 * Turning a group off hides the buttons and menu items that start it. Nothing is deleted: a card that
 * already uses a hidden feature still shows that part (see `sectionShown`), so a repeat or a link can
 * still be taken off, except tracked time, which is only information and hides too. Turning the group
 * back on brings everything back.
 */
export type Feature = "planning" | "linking" | "time" | "fields" | "views" | "automation" | "looks" | "ai" | "chat" | "sprints";

/** How Settings > Features sorts them. */
export const FEATURE_GROUPS = [
  { id: "plan", name: tr("Planning your work") },
  { id: "board", name: tr("Your boards and cards") },
  { id: "more", name: tr("Other people and AI") },
] as const;

/** `words`: what else people may type in Search to find it. */
export const FEATURES: { id: Feature; group: (typeof FEATURE_GROUPS)[number]["id"]; name: string; what: string; words: string }[] = [
  { id: "planning", group: "plan", name: tr("Planning extras"), what: tr("Start dates and repeating tasks"), words: "repeat recurring start date" },
  { id: "linking", group: "plan", name: tr("Linking tasks"), what: tr("Sub-tasks, tasks that block each other, related tasks"), words: "subtask sub-task dependency blocked relation" },
  { id: "views", group: "board", name: tr("More views"), what: tr("List, Timeline and Charts, next to Board and Calendar"), words: "list timeline gantt charts report table" },
  { id: "looks", group: "board", name: tr("Board looks"), what: tr("Backgrounds, card covers and what cards show"), words: "background cover picture color theme" },
  { id: "time", group: "plan", name: tr("Time tracking"), what: tr("Timers, focus countdowns, estimates and tracked time"), words: "timer pomodoro countdown estimate hours" },
  { id: "fields", group: "board", name: tr("Custom fields"), what: tr("Your own fields on cards: numbers, choices, links and more"), words: "property column number" },
  { id: "automation", group: "board", name: tr("Bucket automation"), what: tr("Bucket rules and work-in-progress limits"), words: "rule wip limit automatic" },
  { id: "chat", group: "more", name: tr("Board chat"), what: tr("The chat of boards that have one (Zomello Server)"), words: "messages talk" },
  { id: "sprints", group: "plan", name: tr("Sprints"), what: tr("Plan work in short stretches of a week or two, for teams that like that"), words: "agile scrum iteration" },
  { id: "ai", group: "more", name: tr("AI tools"), what: tr("Work orders and handing cards to an AI chat of your choice"), words: "chatgpt claude assistant" },
];

export type Preset = "simple" | "standard" | "everything";

/** Which groups each preset turns on. Everything not listed is off. */
export const PRESETS: Record<Preset, { name: string; what: string; on: Feature[] }> = {
  simple: { name: tr("Simple"), what: tr("Boards, cards, checklists, labels, due dates, reminders and the calendar"), on: ["chat"] },
  standard: { name: tr("Standard"), what: tr("Adds start dates, repeating tasks, linked tasks, List, Timeline and Charts, and board backgrounds"), on: ["chat", "planning", "linking", "views", "looks"] },
  everything: { name: tr("Everything"), what: tr("Every feature Zomello has"), on: FEATURES.map((f) => f.id) },
};

/** A group is on unless it was turned off, so people who never chose keep every feature they had. Sprints wait until someone wants them. */
export const featureOn = (settings: Pick<Settings, "features">, f: Feature) => (f === "sprints" ? settings.features?.sprints === true : settings.features?.[f] !== false);

/** Feature groups that match what someone typed in Search, on or off, so the ones that are off can be found too. */
export function findFeatures(q: string): typeof FEATURES {
  const t = q.trim().toLowerCase();
  return t.length < 3 ? [] : FEATURES.filter((f) => `${f.name} ${f.what} ${f.words}`.toLowerCase().includes(t));
}

export function turnOnFeature(f: Feature) {
  const st = useStore.getState();
  st.updateSettings({ features: { ...st.data.settings.features, [f]: true } });
  st.toast(tr("{name} is on. Settings > Features turns it off again.", { name: FEATURES.find((x) => x.id === f)!.name }), { key: "discover" });
}

/** Settings, at one of its sections. The page loads the first time it's opened, so wait for it to be there. */
export function openSettingsAt(section: string) {
  useStore.getState().navigate({ page: "settings" });
  const until = Date.now() + 5000;
  const look = () => {
    const el = document.getElementById(`set-${section}`);
    if (el) el.scrollIntoView({ block: "start" });
    else if (Date.now() < until && useStore.getState().route.page === "settings") setTimeout(look, 50);
  };
  setTimeout(look, 50);
}

export function useFeature(f: Feature): boolean {
  return useStore((s) => featureOn(s.data.settings, f));
}

/** Board and Calendar are always there; List, Timeline and Charts come with "More views". */
export const viewShown = (settings: Pick<Settings, "features">, v: ViewMode) => v === "board" || v === "calendar" || featureOn(settings, "views");

/** The preset the current switches match, or null for a custom mix. */
export function currentPreset(settings: Pick<Settings, "features">): Preset | null {
  for (const [id, p] of Object.entries(PRESETS) as [Preset, (typeof PRESETS)[Preset]][])
    if (FEATURES.every((f) => (f.id === "sprints" && settings.features?.sprints === undefined) || featureOn(settings, f.id) === p.on.includes(f.id))) return id;
  return null;
}

export const presetFeatures = (p: Preset): Record<Feature, boolean> =>
  Object.fromEntries(FEATURES.map((f) => [f.id, PRESETS[p].on.includes(f.id)])) as Record<Feature, boolean>;

/** The group behind each part of the card window (parts not listed are always there). */
const SECTION_FEATURE: Partial<Record<CardSection, Feature>> = {
  startDate: "planning",
  repeat: "planning",
  links: "linking",
  time: "time",
  fields: "fields",
  cover: "looks",
};

/** Whether a card already uses this part, so it stays visible even with its group turned off. */
function sectionInUse(card: Card, s: CardSection): boolean {
  switch (s) {
    case "startDate":
      return !!card.startDate;
    case "repeat":
      return !!card.recurrence;
    case "links":
      return card.links.length > 0;
    case "time":
      return card.time.length > 0 || card.estimate != null;
    case "fields":
      return Object.values(card.fields).some((v) => v != null && v !== "");
    case "cover":
      return !!card.cover;
    default:
      return false;
  }
}

/**
 * A part of the card window shows when its group is on, or when this card already uses it (so it can be
 * changed or taken off). Tracked time is the exception: with Time tracking off it's hidden on every card,
 * and kept for when it's turned on again.
 */
export function sectionShown(settings: Pick<Settings, "features">, card: Card, s: CardSection): boolean {
  const f = SECTION_FEATURE[s];
  return !f || featureOn(settings, f) || (s !== "time" && sectionInUse(card, s));
}

/**
 * Whether Customize board lists a part of the card window: not while its group is off, unless it's hidden
 * on this board (it can always be brought back there).
 */
export function sectionOffered(settings: Pick<Settings, "features">, hidden: CardSection[], s: CardSection): boolean {
  const f = SECTION_FEATURE[s];
  return !f || featureOn(settings, f) || hidden.includes(s);
}
