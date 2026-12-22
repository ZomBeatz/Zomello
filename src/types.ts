export type ID = string;

/** A priority's id: one of the standard four ("urgent", "important", "medium", "low") or a board's own. */
export type Priority = string;

/** One of a board's priorities (Customize > Priorities). Listed most important first. */
export interface PriorityDef {
  id: Priority;
  name: string;
  color: string;
  /** Emoji or short mark shown on the card's badge. */
  icon?: string;
  /** Color the card's left edge. */
  stripe?: boolean;
  /** Auto-assign may give it to someone even when they're already full (an emergency). */
  overCapacity?: boolean;
}
/** Card status. "waiting" = blocked on someone else; "onHold" = paused on purpose. */
export type Progress = "notStarted" | "inProgress" | "waiting" | "onHold" | "completed";

export interface Label {
  id: ID;
  name: string;
  color: string;
}

export interface ChecklistItem {
  id: ID;
  text: string;
  done: boolean;
  /** When set, this item mirrors another card (its title, completion and labels). */
  cardId?: ID | null;
  /** Labels on an unlinked item (linked items show the linked card's labels). */
  labelIds?: ID[];
}

export type LinkType = "relates" | "blocks" | "blockedBy";

/** Stored on both cards, with the inverse type on the other side. */
export interface CardLink {
  cardId: ID;
  type: LinkType;
}

export type RecurrenceFreq = "daily" | "weekly" | "monthly" | "yearly";

export interface Recurrence {
  freq: RecurrenceFreq;
  /** Every N days/weeks/months/years. */
  interval: number;
  /** Weekly only: 0 = Sunday … 6 = Saturday. Empty = same weekday as the due date. */
  weekdays: number[];
  /** Last date (yyyy-MM-dd) an occurrence may fall on. */
  until: string | null;
}

export interface Attachment {
  id: ID;
  name: string;
  /** A link/path, or for stored files `attachments/…` (relative to the data dir; data: URL in browser dev). */
  url: string;
  addedAt: number;
  /** True when the file was copied into Zomello's own storage. */
  stored?: boolean;
  size?: number;
  mime?: string;
}

export type ActivityKind =
  | "created"
  | "moved"
  | "board"
  | "progress"
  | "priority"
  | "due"
  | "archived"
  | "restored"
  | "assigned"
  | "unassigned"
  | "renamed";

/** `from`/`to` hold ids or raw values; names are resolved when displayed. */
export interface Activity {
  at: number;
  kind: ActivityKind;
  from?: string | null;
  to?: string | null;
  /** Made by a bucket rule: the bucket whose rule it was. */
  rule?: ID;
  /** Who made the change (their name), on boards more than one person works on. */
  by?: string;
}

export interface TimeEntry {
  id: ID;
  start: number;
  /** null while the timer is running. */
  end: number | null;
}

export type CoverSize = "strip" | "full";

export interface Comment {
  id: ID;
  text: string;
  createdAt: number;
  /** Who wrote it (Settings > People > "me" on that device). Older notes have none. */
  author?: string;
  /** Zomello Server: their account (set by the server). */
  authorId?: ID;
}

export interface Card {
  id: ID;
  boardId: ID;
  listId: ID;
  title: string;
  description: string;
  /** This card's own "Show on cards" choices, over its bucket's and board's (card menu > Card display). */
  badges?: Partial<Record<BadgeKey, BadgeMode>>;
  /** Auto-assign: how much work it is, in points (1, 2, 3, 5, 8). None counts as 1. */
  effort?: number;
  /** Auto-assign chose who has it (Rebalance may change it). Cleared when someone changes it by hand. */
  autoAssigned?: boolean | null;
  labelIds: ID[];
  priority: Priority;
  progress: Progress;
  /** ISO date, yyyy-MM-dd */
  startDate: string | null;
  /** ISO date, yyyy-MM-dd */
  dueDate: string | null;
  /** Local time "HH:mm" on the start date (or the due date when there's no start date). None = all day. */
  startTime?: string | null;
  /** Local time "HH:mm" on the due date. None = all day. */
  dueTime?: string | null;
  /** The day it was added to My Day (yyyy-MM-dd); it's in My Day only on that day. */
  myDay?: string | null;
  checklist: ChecklistItem[];
  attachments: Attachment[];
  comments: Comment[];
  assignees: string[];
  links: CardLink[];
  recurrence: Recurrence | null;
  cover: string | null;
  /** Attachment id of an image attachment used as the cover. */
  coverImage: ID | null;
  coverSize: CoverSize;
  activity: Activity[];
  time: TimeEntry[];
  /** Estimated effort in minutes. */
  estimate: number | null;
  /** Local date-time "yyyy-MM-ddTHH:mm" for a desktop reminder. */
  reminder: string | null;
  /** Custom field values by FieldDef id. */
  fields: Record<ID, FieldValue>;
  order: number;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  /** The sprint it's in (see src/sprints.ts). */
  sprintId?: ID | null;
  /** Bucket rules leave this card alone: moving it, ticking its checklist and "Tidy up" don't change it. */
  skipRules?: boolean;
}

/** A column on a board. Planner calls these "buckets". */
/** Side menu rows that Settings > Appearance can turn off ("places": the other places' sections in the phone app). */
export type SideItem = "quickadd" | "search" | "home" | "myday" | "mytasks" | "inbox" | "places" | "focus" | "archive";
/** The buttons in a phone's top bar. */
export type TopButton = "inbox" | "search" | "quickadd";

export type SortMode = "custom" | "due" | "alpha" | "priority" | "created" | "updated" | "progress";

export interface List {
  id: ID;
  boardId: ID;
  title: string;
  order: number;
  archived: boolean;
  wipLimit: number | null;
  collapsed: boolean;
  /** How cards are shown in this bucket. Display only — the custom (`order`) arrangement is never changed by it. */
  sort: SortMode;
  sortDesc: boolean;
  /** Per-bucket overrides of the board's "Show on cards" settings. */
  badges?: Partial<Record<BadgeKey, BadgeMode>>;
  /**
   * Cards moved (or added) into this bucket get this progress, e.g. a "Done" bucket completes them.
   * A bucket that completes cards also shows them, instead of tucking them under "Show completed".
   */
  autoProgress?: Progress | null;
  /** Labels added to cards moved (or added) into this bucket. */
  arriveLabelIds?: ID[];
  /** Labels given to cards made in this bucket, which stay when the card moves on. */
  newLabelIds?: ID[];
  /** Priority given to cards made in this bucket. */
  newPriority?: Priority | null;
  /** Cards made in this bucket start from this card template (the title typed is kept). */
  newTemplateId?: ID | null;
  /** Cards moved (or added) into this bucket without a due date get one this many days ahead. */
  arriveDueDays?: number | null;
  /** People assigned to cards moved (or added) into this bucket. */
  arriveAssignees?: string[];
  /** Cards moved (or added) into this bucket go on My Day. */
  arriveMyDay?: boolean;
  /** When every checklist item on a card in this bucket gets ticked, the card is completed... */
  checkedComplete?: boolean;
  /** ...and/or moved to this bucket (same board). */
  checkedMoveTo?: ID | null;
  /** When a card in this bucket is marked complete, it moves to this bucket (same board)... */
  doneMoveTo?: ID | null;
  /** ...instead of being completed: it stays open (the bucket it moves to may still complete it). */
  doneStaysOpen?: boolean;
  /** Completed cards in this bucket are archived once they've been completed this many days. */
  archiveAfterDays?: number | null;
  /** Open cards here that are past their due date move to this bucket (same board)... */
  lateMoveTo?: ID | null;
  /** ...and/or get this priority. */
  latePriority?: Priority | null;
  /** Per-bucket override of the board's "hide ticked checklist items on cards". */
  hideChecked?: boolean;
  /** Auto-assign: cards that arrive with no one get the person with the most room (see src/assign.ts). */
  autoAssign?: boolean;
  /** Zomello Server: only these people (and the owner) may move cards in. Empty = everyone. */
  approvers?: ID[];
}

export type BoardBackground =
  | { type: "none" }
  | { type: "color"; value: string }
  | { type: "gradient"; value: string }
  /** value: stored image path (or data: URL in browser dev). */
  | { type: "image"; value: string };

export type BadgeKey =
  | "dates" | "checklist" | "assignees" | "priority" | "description" | "notes" | "links" | "time" | "attachments" | "images" | "creator";
/** off = hidden, icon = compact badge, full = the actual information. */
export type BadgeMode = "off" | "icon" | "full";

/** Sections of the card details window that a board can hide. */
export type CardSection =
  | "assignees" | "labels" | "fields" | "description" | "checklist" | "links" | "files" | "notes" | "activity"
  | "progress" | "priority" | "startDate" | "dueDate" | "reminder" | "repeat" | "time" | "cover" | "moveBoard";

export type FieldType = "text" | "number" | "select" | "checkbox" | "date" | "url";

export interface FieldOption {
  id: ID;
  label: string;
  color: string;
}

export interface FieldDef {
  id: ID;
  name: string;
  type: FieldType;
  /** Choices for "select" fields. */
  options: FieldOption[];
  /** Show the value on the card in the board. */
  showOnCard: boolean;
}

export type FieldValue = string | number | boolean | null;

export interface BoardDisplay {
  columnWidth: "narrow" | "normal" | "wide";
  compact: boolean;
  labelStyle: "text" | "bar";
  badges: Record<BadgeKey, BadgeMode>;
  /** Fade cards that haven't been touched in a while. */
  aging: boolean;
  /** Checklists shown on cards ("Details") leave out ticked items. */
  hideChecked?: boolean;
  /** How many checklist items a card shows before "+3 more" (default 6; 0 = all). */
  checklistMax?: number;
}

export interface Board {
  id: ID;
  title: string;
  description: string;
  color: string;
  /** Emoji shown next to the board name. */
  icon: string | null;
  background: BoardBackground;
  /** Background effects: blur in px (images), dim 0–80 (% darkening). */
  backgroundFx: { blur: number; dim: number };
  display: BoardDisplay;
  fields: FieldDef[];
  hiddenSections: CardSection[];
  labels: Label[];
  archived: boolean;
  starred: boolean;
  /** Only on this device: never shown on your other devices (or your computer, from a phone). */
  private?: boolean;
  /** The board's own priorities, most important first. None: the standard four. */
  priorities?: PriorityDef[];
  /**
   * This computer's board on other people's phones (Settings > Phones & tablets > Whose is it?): who sees it and
   * what they may do. "check" = comment on any card, and set the status and tick checklist items on their own. See src-tauri/src/people.rs.
   */
  share?: Record<string, ShareLevel>;
  /** Details for each person in `share` (Check off extras, Custom permissions). */
  shareRules?: Record<string, ShareRules>;
  /** Auto-assign: what each person can carry on this board. Only people listed here are picked. */
  capacity?: Record<string, Capacity>;
  /** Optional group in the sidebar and on Home (e.g. "Work", "Home"). Null = not in one. */
  category?: string | null;
  /** Calendars shown (read-only) in this board's Calendar view. */
  calendarFeeds?: CalendarFeed[];
  /** Zomello Server only (set by the server): who owns the board, and everyone on it. */
  ownerId?: ID;
  members?: { userId: ID; displayName: string; username: string; role: MemberRole }[];
  /** ...what you may do here, whether it has a chat, and its roles (highest first) when it uses them. */
  mine?: { level: ShareLevel; invite: boolean; moderate: boolean; chat: "none" | "read" | "write"; rules?: RoleRules };
  chat?: boolean;
  style?: "simple" | "roles";
  roles?: BoardRole[];
  sprints?: Sprint[];
  /** A message everyone on the board sees at its top (components/BoardNotice.tsx): when, and who wrote it. */
  notice?: { text: string; at: number; by?: string } | null;
  order: number;
  createdAt: number;
}

export interface Sprint {
  id: ID;
  name: string;
  /** yyyy-MM-dd */
  start: string;
  end: string;
  state: "planned" | "active" | "done";
}

export type GroupBy = "bucket" | "progress" | "priority" | "assignee" | "label" | "due";
export type ViewMode = "board" | "list" | "calendar" | "timeline" | "charts";
export type DueFilter = "any" | "overdue" | "today" | "week" | "none";

export interface Filter {
  text: string;
  labelIds: ID[];
  priorities: Priority[];
  progress: Progress[];
  assignees: string[];
  due: DueFilter;
  /** Only this card and the cards related to it (parents, sub-tasks, links). */
  relatedTo: ID | null;
  /** Follow relations all the way (whole chain), not just direct ones. */
  relatedDeep: boolean;
  /** Only cards waiting on unfinished tasks, or only cards that aren't. */
  blocked?: "any" | "blocked" | "notBlocked";
  /** Cards with no labels count as matching the Labels choices. */
  noLabels?: boolean;
  /** Hide cards wearing any of these labels. */
  notLabelIds?: ID[];
  /**
   * Custom field id → values that match (any of them): option ids for choice fields, "yes"/"no" for
   * checkboxes, "set"/"empty" for the rest.
   */
  fields?: Record<ID, string[]>;
  /** Only cards in this sprint ("none": in no sprint). */
  sprint?: ID | null;
}

export interface SavedFilter {
  id: ID;
  name: string;
  boardId: ID;
  filter: Filter;
}

export interface BoardUi {
  view: ViewMode;
  groupBy: GroupBy;
  filter: Filter;
  /** Group ids whose "Completed" section is expanded on the board view. */
  showCompleted: string[];
  /** Bucket the last checklist spin-off from this board went to (default for the next one). */
  lastSpinOffList?: ID;
}

export interface ReminderSettings {
  enabled: boolean;
  /** "HH:mm" — once a day, a summary of what's due / late. */
  digestTime: string;
  digest: boolean;
}

/** Something Zomello can tell you about (Settings > Notifications; see notifications.ts). */
export type NotifyKind = "reminder" | "assigned" | "mention" | "comment" | "changes" | "request" | "chatMention" | "chat" | "people" | "focus" | "updates";
/** "pop": a notification (a note inside Zomello while you're using it). "quiet": only the inbox or the chat's count. "off": not at all. */
export type NotifyHow = "pop" | "quiet" | "off";
/** One board's chat: tell every message, only mentions and replies, or nothing (they still wait in the inbox). */
export type ChatNotify = "all" | "mentions" | "none";
export type NotifyLevel = "all" | "mine" | "reminders";

export interface NotifySettings {
  /** Basic: one choice for everything (`level`). Advanced: a choice for each kind, and quiet hours. Missing: basic. */
  mode?: "basic" | "advanced";
  /** Missing: "mine". */
  level?: NotifyLevel;
  /** Advanced: kinds not listed follow `level`. Kept while Basic is picked. */
  kinds?: Partial<Record<NotifyKind, NotifyHow>>;
  /** Advanced: no notifications between these times ("HH:mm"), except card reminders and the daily summary. */
  quiet?: { on: boolean; from: string; to: string };
  /** A board's own choice for its chat (the bell in the chat). */
  chats?: Record<ID, ChatNotify>;
}

export interface A11ySettings {
  /** Turn off animations and transitions. */
  reduceMotion: boolean;
  /** Stronger borders and text contrast. */
  highContrast: boolean;
  /** Always underline links. */
  underlineLinks: boolean;
  /** Extra letter, word and line spacing (easier reading, dyslexia-friendly). */
  readableSpacing: boolean;
  /** Thick, always-visible keyboard focus outline. */
  strongFocus: boolean;
  /** Bigger buttons and checkboxes. */
  largerTargets: boolean;
}

/** A Zomello Server added in Settings → Zomello Servers. */
export interface ServerEntry {
  id: ID;
  name: string;
  /** scheme://host:port */
  url: string;
  /** "computer": a computer running the Zomello app with Phones & tablets on (phone app only). */
  kind?: "server" | "computer";
}

export interface Settings {
  theme: "system" | "light" | "dark";
  me: string;
  people: string[];
  /** Accent color override; null = brand default. */
  accent: string | null;
  density: "compact" | "normal" | "comfortable";
  weekStartsOn: 0 | 1;
  defaultView: ViewMode;
  sidebarCollapsed: boolean;
  reminders: ReminderSettings;
  /** What tells you about what, and how (Settings > Notifications). */
  notify?: NotifySettings;
  /** Page zoom, 1 = 100%. Ctrl + mouse wheel, Ctrl +/-/0. */
  zoom: number;
  /** Default length of a focus countdown, minutes. */
  focusMinutes: number;
  focusSound: boolean;
  a11y: A11ySettings;
  /** Look of the whole app: the ZomBeatz blue and orange, or a theme found as an Easter egg. */
  style: AppStyle;
  /** Easter-egg styles found so far (they show up in Settings once found). */
  unlockedStyles: AppStyle[];
  /** The version whose "New in Zomello" note has been seen (e.g. "0.6"). */
  seenWhatsNew?: string;
  /** Check GitHub once a day for a newer version (only on copies from GitHub; see updates.ts). On unless set to false. */
  checkUpdates?: boolean;
  /** A new version you said to skip: it isn't mentioned again, but the next one is. */
  skippedVersion?: string;
  /** Copies that can update themselves: download a new version quietly and install it when Zomello quits. On unless false. */
  installOnQuit?: boolean;
  /** When the welcome guide was finished (ms), so Home can offer more features after a while. */
  onboardedAt?: number;
  /** Side menu items turned off in Settings > Appearance, to make room. Archive is still in Settings > Data. */
  sideHidden?: SideItem[];
  /**
   * Archive, Settings and Help (and Admin) in one menu at the bottom of the side menu, opened from your name
   * (or "Settings and more"): "on", "off", or unset for phones and short screens only (see layout.ts).
   */
  footMenu?: "on" | "off";
  /** The side menu's spacing: "compact" (less room between rows), "icons" (also its pages as one row of icons), or unset. */
  sideSpacing?: "compact" | "icons";
  /** Phones: buttons turned off in the top bar. Unset: Quick add follows the side menu's Quick add. */
  topHidden?: TopButton[];
  /** Phones: the top bar's buttons in one ⋯ menu. */
  topMenu?: boolean;
  /** The phone app: the status bar. Unset ("auto"): hidden when sideways on phones and foldables, not tablets (statusBar.ts). */
  statusBar?: "auto" | "show" | "landscape" | "hide";
  /** Page intros put away with "dismiss" (e.g. "myday", "mytasks"). */
  hiddenIntros?: string[];
  /** The welcome guide has been seen (or skipped). */
  onboarded: boolean;
  /** Board categories folded shut in the sidebar. */
  collapsedCategories: string[];
  /** Categories ("sections") made on their own, so they show even before a board is in them. */
  sections?: string[];
  /** Phones and tablets: your other devices connected to the same computer may see this one's boards. */
  shareWithDevices?: boolean;
  /** The app icon on this device: a found style's, or classic (see app_icon.rs). */
  appIcon?: AppStyle;
  /** Phones and tablets: your computer keeps a copy of this device's boards (see backup.rs). */
  backupToComputer?: boolean;
  /** ...including private boards, locked with a password set on this device. */
  backupPrivate?: boolean;
  /** Read repeats typed at the end of a new task's title ("every monday"). Default on. */
  titleRepeats?: boolean;
  /** Party Cat's cat sings now and then (and when clicked). */
  catSings?: boolean;
  /** How board chats look to you. */
  chatLook?: "list" | "bubbles" | "compact";
  /** Desktop app: closing the window keeps Zomello running in the tray. */
  runInBackground: boolean;
  /** Zomello Servers this app can open (Plex style), alongside the boards stored here. */
  servers?: ServerEntry[];
  /** Feature groups turned on or off in Settings > Features (see features.ts). Missing = on. */
  features?: Partial<Record<import("./features").Feature, boolean>>;
  /** Ask AI: never let an AI's answer set start or due dates (kept, and synced, until changed). */
  aiNoDates?: boolean;
  /** false: the mouse wheel only scrolls up and down on a board, never sideways (Shift+wheel still does). */
  wheelSideways?: boolean;
  /** Keep attached photos as they are; normally big ones are made smaller (in the app; a server decides for itself). */
  keepPhotos?: boolean;
}

export type AppStyle = "classic" | "bassdrop" | "partycat" | "undead" | "campfire" | "walkie" | "dialup" | "nicelist";

/** On a Zomello Server board: the owner, "member" (can change anything), "check" (comments, plus status and checklist ticks on their own cards) "view", or one of the board's own roles ("r:" and its id). */
export type MemberRole = "owner" | "member" | "check" | "view" | `r:${string}`;

/** One of a server board's own roles. Only people who hand out roles get `rules`. */
export interface BoardRole {
  id: ID;
  name: string;
  color?: string;
  rules?: RoleRules;
}

/** A reusable card blueprint. Labels are stored by name so templates work on any board. */
export interface CardTemplate {
  id: ID;
  name: string;
  createdAt: number;
  title: string;
  description: string;
  checklist: string[];
  labels: { name: string; color: string }[];
  priority: Priority;
  assignees: string[];
  recurrence: Recurrence | null;
  cover: string | null;
  estimate: number | null;
}

/** A board to start new boards from: built in (boardTemplates.ts) or saved from one of yours (board menu > Save as template). */
export interface BoardTemplate {
  id: string;
  name: string;
  icon: string;
  color: string;
  about: string;
  labels: { name: string; color: string }[];
  lists: {
    name: string;
    cards: { title: string; labels?: string[]; checklist?: string[]; description?: string; priority?: Priority }[];
    /** The bucket's rules (Save as template > Bucket rules): other buckets by their place (0, 1…), labels by name. */
    rules?: TemplateRules;
  }[];
  /** What cards on a board made from it show (e.g. checklists ticked right on the card), over the usual. */
  badges?: Partial<Record<BadgeKey, BadgeMode>>;
  /** The board's look (Save as template > Look): background, card layout, hidden card sections, priorities. */
  look?: {
    background?: BoardBackground;
    backgroundFx?: { blur: number; dim: number };
    display?: Partial<BoardDisplay>;
    hiddenSections?: CardSection[];
    priorities?: PriorityDef[];
  };
  /** Saved by you (can be renamed and deleted). */
  createdAt?: number;
}

/** A bucket's rules in a template: the same as List's, with buckets as places and labels as names. */
export type TemplateRules = Partial<
  Pick<List, "autoProgress" | "newPriority" | "arriveDueDays" | "arriveMyDay" | "checkedComplete" | "doneStaysOpen" | "latePriority" | "archiveAfterDays" | "autoAssign" | "wipLimit">
> & {
  arriveLabels?: string[];
  newLabels?: string[];
  checkedMoveTo?: number;
  lateMoveTo?: number;
  doneMoveTo?: number;
};

export type ShareLevel = "view" | "check" | "edit" | "custom";
/** A bucket as one person sees it (Custom permissions). "lead" = in charge: also adds, removes and re-assigns. */
export type BucketAccess = "hidden" | "see" | "work" | "lead";

/** One person's details on a shared board (Check off extras, or everything for Custom). See people.rs. */
export interface ShareRules {
  /** Custom: each bucket's access; buckets not listed (and new ones) get `otherBuckets`. */
  buckets?: Record<ID, BucketAccess>;
  otherBuckets?: BucketAccess;
  comment?: boolean;
  /** Set the status and tick checklists: on their own cards, or any card in buckets they work in. */
  status?: "none" | "own" | "any";
  /** Take unassigned cards. */
  pickUp?: boolean;
  /** Give their cards to someone else. */
  handOff?: boolean;
  /** Check off: move their own cards between buckets. */
  moveOwn?: boolean;
  /** Edit what a card says: title, notes, dates, labels, fields, effort, priority. */
  details?: boolean;
  create?: boolean;
  /** Archive or delete cards in buckets they work in. */
  archive?: boolean;
  /** The priorities they may set (and change cards from). None: any. */
  priorities?: Priority[];
}

/** What a role may do (server/src/access.rs). */
export interface RoleRules extends ShareRules {
  /** Anything on the board. */
  full?: boolean;
  /** Invite people and hand out lower roles. */
  invite?: boolean;
  /** Delete other people's chat messages. */
  moderate?: boolean;
  chat?: "none" | "read" | "write";
}

/** Auto-assign: how much one person can carry on a board. */
export interface Capacity {
  /** Effort points they can have at once (unfinished cards on this board). */
  points: number;
  /** The biggest card (in effort points) they should get. None: any. */
  maxCard?: number;
}

export interface AppData {
  version: 1;
  /** On a person's phone: whose (the computer sends only their boards). Never set on the computer. */
  person?: string;
  boards: Record<ID, Board>;
  lists: Record<ID, List>;
  cards: Record<ID, Card>;
  savedFilters: SavedFilter[];
  templates: CardTemplate[];
  /** Your own board templates (the built-in ones aren't stored). */
  boardTemplates: BoardTemplate[];
  ui: Record<ID, BoardUi>;
  settings: Settings;
}

export type Route =
  | { page: "home" }
  | { page: "mytasks" }
  | { page: "myday" }
  | { page: "board"; boardId: ID }
  | { page: "archive" }
  | { page: "settings" }
  /** Zomello Server: admins only. */
  | { page: "admin" };

/** A countdown ("focus") timer, optionally tied to a card's time tracking. */
export interface FocusTimer {
  cardId: ID | null;
  label: string;
  durationMs: number;
  /** When running: the moment it hits zero. */
  endsAt: number | null;
  /** When paused: time left. */
  remainingMs: number;
}

/** An iCal (.ics) address whose events show in a board's Calendar view, e.g. a Google Calendar. */
export interface CalendarFeed {
  id: ID;
  name: string;
  url: string;
  color: string;
  /** Hidden from the calendar without removing it. */
  show?: boolean;
}
