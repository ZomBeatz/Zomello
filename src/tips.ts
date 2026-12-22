import { useStore } from "./store";
import { currentPreset, FEATURES, featureOn, turnOnFeature } from "./features";
import { isServer } from "./server";
import { isPhoneOrTablet } from "./storage";
import { openAccount } from "./social";
import { tr } from "./i18n";
import type { Settings } from "./types";

/**
 * "Did you know?": features that are easy to miss (shortcuts, menus, settings), and the ones that are switched off,
 * with a button that turns them on. Home shows one a day,
 * Help lists them all. Only tips that fit this device and these settings are shown.
 */
export interface Tip {
  id: string;
  text: string;
  /** Opens or points at the feature. */
  show?: { label: string; run: () => void };
  fits?: (s: Settings) => boolean;
}

const desk = () => !isPhoneOrTablet;
const st = () => useStore.getState();

export const TIPS: Tip[] = [
  { id: "search", text: tr("Ctrl K searches every card, board, comment and checklist at once."), fits: desk, show: { label: tr("Search"), run: () => st().setOverlay({ searchOpen: true }) } },
  { id: "quick-add", text: tr("Press N anywhere for Quick add. End the title with a date like \"tomorrow 3pm\" or \"friday\" and it becomes the due date."), fits: desk, show: { label: tr("Quick add"), run: () => st().setOverlay({ quickAddOpen: true }) } },
  { id: "select", text: tr("Ctrl+click or Shift+click several cards, then move, label or complete them all at once from the bar that appears."), fits: desk },
  { id: "right-click", text: tr("Right-click a card, a bucket or a board in the menu for everything you can do with it."), fits: desk },
  { id: "hold", text: tr("Press and hold a card, a bucket or a board in the menu for everything you can do with it."), fits: () => isPhoneOrTablet },
  { id: "undo", text: tr("Ctrl Z undoes almost anything, even a deleted card. Undo on the message that pops up does the same."), fits: desk },
  { id: "window", text: tr("Middle-click a board in the menu to open it in its own window, next to another one."), fits: () => desk() && !isServer },
  { id: "my-day", text: tr("My Day is a short list for today. Add a card to it from the card's menu, from any board."), show: { label: tr("Open My Day"), run: () => st().navigate({ page: "myday" }) } },
  { id: "my-tasks", text: tr("My Tasks gathers every card assigned to you, from all your boards, in one list."), show: { label: tr("Open My Tasks"), run: () => st().navigate({ page: "mytasks" }) } },
  { id: "templates", text: tr("Save a board as a template from its ⋯ menu, then start new boards from it, with its buckets, labels and rules."), show: { label: tr("See templates"), run: () => st().setOverlay({ templatesOpen: true }) } },
  { id: "import", text: tr("Coming from Trello or Microsoft Planner? Import brings your boards over, or paste the link of a public Trello board or a template from Trello's gallery."), show: { label: tr("Import"), run: () => st().setOverlay({ importOpen: true }) } },
  { id: "calendar-feed", text: tr("Your dated cards can show in Google Calendar, Outlook or Apple Calendar: Settings > Account > Your dates in your calendar app."), fits: () => isServer, show: { label: tr("Set it up"), run: openAccount } },
  { id: "two-step", text: tr("Two-step sign-in keeps your account safe even if someone learns your password: Settings > Account."), fits: () => isServer, show: { label: tr("Turn it on"), run: openAccount } },
  { id: "ask-ai", text: tr("Ask AI at the top of a board drafts cards, tidies up or plans a whole board with any AI you like. You see every change first."), fits: (s) => featureOn(s, "ai") },
  { id: "group-by", text: tr("Group by at the top of a board sorts the cards by progress, priority, who's on them, label or due date, without moving them."), fits: desk },
  { id: "go-to-bucket", text: tr("On a wide board, Go to bucket at the bottom jumps straight to any bucket."), fits: desk },
  { id: "focus", text: tr("The Focus timer counts down a stretch of work on one card and logs the time to it."), fits: (s) => featureOn(s, "time") },
  { id: "backups", text: tr("Zomello keeps a backup every 30 minutes. Settings > Data & backups brings back any of them."), fits: () => !isServer, show: { label: tr("Open backups"), run: () => st().navigate({ page: "settings" }) } },
  { id: "board-file", text: tr("Send someone a copy of a board, attachments included: the board's ⋯ menu > Save as board file."), fits: () => !isServer },
  { id: "board-message", text: tr("Something everyone on a board should know? Add a board message from its ⋯ menu, and it shows at the top of the board.") },
  { id: "phones", text: tr("Your boards on your phone too: Settings > Phones & tablets connects it to this computer."), fits: () => desk() && !isServer },
  // What a preset left switched off, so people hear that it exists. Not for someone with their own mix: they chose.
  // AI tools are only for people who go looking, and board chat only means something on a Zomello Server.
  ...FEATURES.filter((f) => f.id !== "ai" && (f.id !== "chat" || isServer)).map(
    (f): Tip => ({
      id: `off-${f.id}`,
      text: tr("“{name}” is a feature that's switched off right now. What it's for: {what}.", { name: f.name, what: f.what }),
      show: { label: tr("Turn on"), run: () => turnOnFeature(f.id) },
      fits: (s) => !featureOn(s, f.id) && !!currentPreset(s),
    }),
  ),
];

export const tipsFor = (s: Settings) => TIPS.filter((t) => !t.fits || t.fits(s));

/** Today's tip: the same all day, a different one tomorrow. `skip` moves on (Next tip). */
export function tipOfTheDay(s: Settings, skip = 0): Tip | null {
  const list = tipsFor(s);
  if (!list.length) return null;
  const day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60_000) / 86_400_000);
  return list[(day + skip) % list.length];
}
