import { colorName } from "../colorName";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { applyUpdate, canCheckUpdates, checkForUpdate, downloadAction, downloadUpdate, fileFor, openRelease, updateAvailable, useUpdates } from "../updates";
import { openWhatsNew } from "./WhatsNew";

import { Accessibility, Archive, Blocks, CalendarPlus, Download, FileUp, Minus, Plus, Eraser, LayoutTemplate, Repeat, RotateCcw, Trash2, Upload, UserPlus, X } from "lucide-react";
import { DiscordCard } from "./DiscordCard";
import { clearLog, readLog } from "../logs";
import { copyText } from "../clipboard";
import { exportCalendarFile } from "../icsExport";
import type { AppStyle, ViewMode } from "../types";
import { normalize, useStore } from "../store";
import {
  cleanupStoredFiles, dataLocation, deviceWord, exportFile, inTauri, isDesktopApp, isMobileApp, isPhoneOrTablet, listBackups, openExternal, readBackup, type BackupInfo,
} from "../storage";
import { PALETTE } from "../utils";
import { ShortcutList } from "./ShortcutList";
import { setZoom, ZOOM_MAX, ZOOM_MIN } from "../zoom";
import type { A11ySettings } from "../types";
import { ask, Avatar, InlineEdit } from "./ui";
import { DevicesPanel } from "./DevicesPanel";
import { ServersPanel } from "./ServersPanel";
import { DesktopPanel } from "./DesktopPanel";
import { AccountPanel } from "./AccountPanel";
import { AccessKeysPanel } from "./AccessKeys";
import { TeamsPanel } from "./TeamsPanel";
import { isServer } from "../server";
import { LogoMark } from "./Logo";
import { padPressed, preloadPads, type Vowel } from "../partyCat";
import { isRemote } from "../remote";
import { currentPreset, FEATURE_GROUPS, FEATURES, featureOn, PRESETS, presetFeatures, viewShown, type Preset } from "../features";
import { NotificationsPanel } from "./NotifySettings";
import { openNotificationSettings } from "../social";
import { tr, trx, format } from "../i18n";
import { LanguageLabel, LanguageRow } from "./LanguageRow";
import { sideShown, toggled, topHidden } from "../layout";
import { canSetStatusBar } from "../statusBar";
import { isUnfoldedIPhone } from "../duo";
import { placesMode } from "../placeLists";

const A11Y_OPTIONS: { key: keyof A11ySettings; name: string; hint: string }[] = [
  { key: "highContrast", name: tr("High contrast"), hint: tr("Stronger borders and text; turns off card fading") },
  { key: "reduceMotion", name: tr("Reduce motion"), hint: tr("No animations (also follows your system setting)") },
  { key: "strongFocus", name: tr("Strong focus outline"), hint: tr("Thick ring around whatever the keyboard is on") },
  { key: "largerTargets", name: tr("Larger click targets"), hint: tr("Bigger buttons, checkboxes and menu items") },
  { key: "readableSpacing", name: tr("Readable spacing"), hint: tr("Extra letter, word and line spacing") },
  { key: "underlineLinks", name: tr("Underline links"), hint: tr("Make every link stand out without color") },
];

const ACCENTS = ["#2580c3", "#ec6a3f", ...PALETTE.filter((c) => c !== "#0ea5e9")];

export function SettingsPage() {
  const settings = useStore((s) => s.data.settings);
  const templates = useStore((s) => s.data.templates);
  const { updateSettings, replaceData, updateTemplate, deleteTemplate } = useStore.getState();
  const [person, setPerson] = useState("");
  /** Value shown while the zoom slider is being dragged (applied on release). */
  const [zoomDraft, setZoomDraft] = useState<number | null>(null);
  const [location, setLocation] = useState("");
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // The menu at the top takes more rows on narrow screens: jumps to a section land just below it.
  const navRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    // Measured before the page shows, so a link straight to a section lands right too.
    const measure = () => nav.parentElement?.style.setProperty("--settings-nav-h", `${nav.offsetHeight}px`);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(nav);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    void dataLocation().then(setLocation);
    void listBackups().then(setBackups).catch(() => setBackups([]));
  }, []);

  const doExport = async () => {
    try {
      const json = JSON.stringify(useStore.getState().data, null, 2);
      const path = await exportFile(json, `zomello-export-${format(new Date(), "yyyy-MM-dd-HHmm")}.json`, (share) =>
        useStore.getState().toast(tr("Your export is ready."), { action: { label: tr("Share"), run: share } }),
      );
      if (path) setMsg({ text: tr("Exported to {path}", { path }) });
    } catch (e) {
      setMsg({ text: tr("Export failed: {e}", { e }), error: true });
    }
  };

  const importJson = async (json: string, source: string) => {
    try {
      const data = normalize(JSON.parse(json));
      const n = Object.keys(data.cards).length;
      if (!(await ask(tr("Replace ALL current data with {source} ({nCount} boards, {n} cards)? You can undo this with Ctrl+Z.", { source, nCount: Object.keys(data.boards).length, n }), { okText: tr("Replace"), danger: true })))
        return;
      replaceData(data);
      setMsg({ text: tr("Loaded {source}.", { source }) });
    } catch (e) {
      setMsg({ text: tr("Could not import: {e}", { e }), error: true });
    }
  };

  const cleanup = async () => {
    const d = useStore.getState().data;
    const refs = new Set<string>();
    for (const c of Object.values(d.cards)) for (const a of c.attachments) if (a.stored) refs.add(a.url);
    for (const b of Object.values(d.boards)) if (b.background.type === "image") refs.add(b.background.value);
    try {
      const n = await cleanupStoredFiles(refs);
      setMsg({ text: n ? (n === 1 ? tr("Removed 1 unused file.") : tr("Removed {n} unused files.", { n })) : tr("No unused files found.") });
    } catch (e) {
      setMsg({ text: tr("Cleanup failed: {e}", { e }), error: true });
    }
  };

  const addPerson = () => {
    const p = person.trim();
    if (p && !settings.people.includes(p)) updateSettings({ people: [...settings.people, p] });
    setPerson("");
  };

  // Each row's label names its box for screen readers ("New boards open in"), unless the box has its own name.
  const pageRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    pageRef.current?.querySelectorAll<HTMLElement>(".field-row").forEach((row, i) => {
      const label = row.querySelector<HTMLLabelElement>(":scope > label");
      if (!label) return;
      if (!label.id) label.id = `set-row-${i}`;
      row.querySelectorAll("select, input:not([type=checkbox]):not([type=radio])").forEach((el) => {
        const named = el.hasAttribute("aria-label") || el.hasAttribute("aria-labelledby") || !!(el as HTMLInputElement).labels?.length;
        if (!named) el.setAttribute("aria-labelledby", label.id);
      });
    });
  });

  return (
    <div className="page settings" ref={pageRef}>
      <h1>{tr("Settings")}</h1>
      <nav className="settings-nav" ref={navRef} aria-label={tr("Settings sections")}>
        <button
          className="settings-nav-language"
          onClick={() => {
            const el = document.getElementById("set-language");
            el?.scrollIntoView({ block: "center" });
            el?.focus();
          }}
        >
          <LanguageLabel />
        </button>
        {[
          ...(isServer ? [["account", tr("Account")], ["teams", tr("Teams")], ["keys", tr("Access keys")]] : []),
          ["appearance", tr("Appearance")],
          ["features", tr("Features")],
          ["accessibility", tr("Accessibility")],
          ["people", tr("People")],
          ["reminders", tr("Notifications")],
          ["templates", tr("Templates")],
          ...(!isServer && !isRemote ? [["servers", tr("Servers")]] : []),
          ...(isDesktopApp ? [["desktop", tr("Desktop app")], ["devices", tr("Phones & tablets")]] : []),
          ["data", tr("Data & backups")],
          ["about", tr("About")],
          // Phones and tablets have no keyboard to use them with.
          ...(isPhoneOrTablet ? [] : [["shortcuts", tr("Shortcuts")]]),
        ].map(([id, name]) => (
          <button key={id} onClick={() => document.getElementById(`set-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
            {name}
          </button>
        ))}
      </nav>

      {/* First, like its button above: someone who can't read the rest finds it. */}
      <section className="panel" aria-label={tr("Language")}>
        <LanguageRow />
      </section>

      {isServer && <AccountPanel />}
      {isServer && <TeamsPanel />}
      {isServer && <AccessKeysPanel />}

      <section className="panel" id="set-appearance">
        <h3>{tr("Appearance")}</h3>
        <div className="field-row">
          <label>{tr("Theme")}</label>
          <div className="seg">
            {(["system", "light", "dark"] as const).map((t) => (
              <button key={t} className={settings.theme === t ? "active" : ""} onClick={() => updateSettings({ theme: t })}>
                {{ system: tr("System"), light: tr("Light"), dark: tr("Dark") }[t]}
              </button>
            ))}
          </div>
        </div>
        {settings.unlockedStyles.length > 0 && (
          <div className="field-row">
            <label>{tr("Style")}</label>
            <div className="seg style-seg">
              <button className={settings.style === "classic" ? "active" : ""} onClick={() => updateSettings({ style: "classic" })}>
                {tr("Classic")}
              </button>
              {settings.unlockedStyles.includes("bassdrop") && (
                <button className={settings.style === "bassdrop" ? "active" : ""} onClick={() => updateSettings({ style: "bassdrop" })}>
                  {tr("🎧 Bass Drop")}
                </button>
              )}
              {settings.unlockedStyles.includes("partycat") && (
                <button className={settings.style === "partycat" ? "active" : ""} onClick={() => updateSettings({ style: "partycat" })}>
                  {tr("🐱 Party Cat")}
                </button>
              )}
              {settings.unlockedStyles.includes("undead") && (
                <button className={settings.style === "undead" ? "active" : ""} onClick={() => updateSettings({ style: "undead" })}>
                  {tr("🧟 Undead")}
                </button>
              )}
              {(["campfire", "walkie", "dialup", "nicelist"] as AppStyle[])
                .filter((s) => settings.unlockedStyles.includes(s))
                .map((s) => (
                  <button key={s} className={settings.style === s ? "active" : ""} onClick={() => updateSettings({ style: s })}>
                    {{ campfire: tr("🔥 Campfire"), walkie: tr("📻 Walkie-Talkie"), dialup: tr("💾 Dial-Up"), nicelist: tr("🎄 Nice List") }[s as "campfire"]}
                  </button>
                ))}
            </div>
            <button
              className="btn ghost sm"
              title={tr("Put the found styles back into hiding (they can be found again)")}
              onClick={async () => {
                if (!(await ask(tr("Hide the styles you've found? Zomello goes back to classic, and they can be found again the same way."), { okText: tr("Hide them") })))
                  return;
                updateSettings({ unlockedStyles: [], style: "classic", appIcon: "classic" });
                useStore.getState().toast(tr("Hidden again."));
              }}
            >
              {tr("Hide found styles")}
            </button>
          </div>
        )}
        {settings.unlockedStyles.some((s) => s === "bassdrop" || s === "partycat") && inTauri && (
          <div className="field-row">
            <label>{tr("App icon")}</label>
            <div className="seg">
              {/* Only these have app icons (yet). */}
              {(["classic", ...settings.unlockedStyles.filter((s) => s === "bassdrop" || s === "partycat")] as AppStyle[]).map((s) => (
                <button key={s} className={(settings.appIcon ?? "classic") === s ? "active" : ""} onClick={() => updateSettings({ appIcon: s })}>
                  {s === "classic" ? tr("Classic") : s === "bassdrop" ? tr("Bass Drop") : tr("Party Cat")}
                </button>
              ))}
            </div>
            <small className="muted">
              {isMobileApp ? tr("The icon on this {deviceWord}'s home screen.", { deviceWord }) : tr("The icon on Zomello's windows and in the tray while it runs.")}
            </small>
          </div>
        )}
        {settings.style === "partycat" && (
          <label className="check-row">
            <input type="checkbox" checked={settings.catSings !== false} onChange={(e) => updateSettings({ catSings: e.target.checked })} />
            {tr("Let the cat sing (now and then, and when you click it)")}
          </label>
        )}
        <div className="field-row">
          <label>{tr("Accent")}</label>
          <div className="swatches">
            <button
              className={`swatch none ${settings.accent === null ? "sel" : ""}`}
              title={{ classic: tr("Zomello blue"), bassdrop: tr("Bass Drop pink"), partycat: tr("Party Cat teal"), undead: tr("Undead slime green"), campfire: tr("Campfire ember"), walkie: tr("Walkie-Talkie screen green"), dialup: tr("Dial-Up blue"), nicelist: tr("Nice List red") }[settings.style] + tr(" (default)")}
              style={{
                background: {
                  classic: "linear-gradient(135deg, #2580c3, #4fb0ec)",
                  bassdrop: "linear-gradient(135deg, #ff3fa4, #22e1ff)",
                  partycat: "linear-gradient(135deg, #3dd6d0, #ff5e7e)",
                  undead: "linear-gradient(135deg, #8fd14f, #b3261e)",
                  campfire: "linear-gradient(135deg, #ff9a4a, #0f1830)",
                  walkie: "linear-gradient(135deg, #b9d08f, #3d4a35)",
                  dialup: "linear-gradient(135deg, #1c3f94, #2f8286)",
                  nicelist: "linear-gradient(135deg, #c8102e, #0f7a3a)",
                }[settings.style],
              }}
              onClick={() => updateSettings({ accent: null })}
            />
            {ACCENTS.map((c) => (
              <button
                key={c}
                className={`swatch ${settings.accent === c ? "sel" : ""}`}
                style={{ background: c }}
                onClick={() => updateSettings({ accent: c })}
                aria-label={colorName(c)}
                aria-pressed={settings.accent === c}
                title={colorName(c)}
              />
            ))}
            <label className="swatch custom" title={tr("Any color")}>
              <input type="color" aria-label={tr("Any color")} value={settings.accent ?? "#2580c3"} onChange={(e) => updateSettings({ accent: e.target.value })} />
            </label>
          </div>
        </div>
        <div className="field-row">
          <label>{tr("Density")}</label>
          <div className="seg">
            {(["compact", "normal", "comfortable"] as const).map((d) => (
              <button key={d} className={settings.density === d ? "active" : ""} onClick={() => updateSettings({ density: d })}>
                {tr(d[0].toUpperCase() + d.slice(1))}
              </button>
            ))}
          </div>
        </div>
        {isServer && featureOn(settings, "chat") && (
          <div className="field-row">
            <label>{tr("Board chats")}</label>
            <div className="seg">
              {(
                [
                  ["list", tr("Roomy")],
                  ["bubbles", tr("Bubbles")],
                  ["compact", tr("Compact")],
                ] as const
              ).map(([v, name]) => (
                <button key={v} className={(settings.chatLook ?? "list") === v ? "active" : ""} onClick={() => updateSettings({ chatLook: v })}>
                  {name}
                </button>
              ))}
            </div>
            <button className="btn ghost sm" onClick={() => openNotificationSettings()}>
              {tr("Chat notifications…")}
            </button>
          </div>
        )}
        <div className="field-row">
          <label>{tr("Week starts on")}</label>
          <div className="seg">
            <button className={settings.weekStartsOn === 0 ? "active" : ""} onClick={() => updateSettings({ weekStartsOn: 0 })}>
              {tr("Sunday")}
            </button>
            <button className={settings.weekStartsOn === 1 ? "active" : ""} onClick={() => updateSettings({ weekStartsOn: 1 })}>
              {tr("Monday")}
            </button>
          </div>
        </div>
        <div className="field-row">
          <label>{tr("New boards open in")}</label>
          <select value={settings.defaultView} onChange={(e) => updateSettings({ defaultView: e.target.value as ViewMode })}>
            <option value="board">{tr("Board view")}</option>
            {viewShown(settings, "list") && <option value="list">{tr("List view")}</option>}
            <option value="calendar">{tr("Calendar view")}</option>
            {viewShown(settings, "timeline") && <option value="timeline">{tr("Timeline view")}</option>}
          </select>
        </div>
        <div className="field-row">
          <label>{tr("Side menu")}</label>
          <div className="col">
            {(
              [
                ["quickadd", tr("Quick add (N still opens it)")],
                ["search", tr("Search (Ctrl K still opens it)")],
                ["home", tr("Home (the logo still goes Home)")],
                ["myday", tr("My Day")],
                ["mytasks", tr("My Tasks")],
                ...(isServer ? [["inbox", tr("Inbox (it still shows when something new comes in)")] as const] : []),
                ...(placesMode ? [["places", tr("Other places, like This phone or Computer (one Other places row lists them)")] as const] : []),
                ["focus", tr("Focus timer")],
                ["archive", tr("Archive (also in Settings > Data)")],
              ] as const
            ).map(([id, name]) => (
              <label key={id} className="check-row">
                <input
                  type="checkbox"
                  checked={sideShown(settings, id)}
                  onChange={(e) => {
                    const next = toggled(settings.sideHidden, id, e.target.checked);
                    updateSettings({ sideHidden: next.length ? next : undefined });
                  }}
                />
                {trx("Show {name}", { name })}
              </label>
            ))}
          </div>
        </div>
        <div className="field-row">
          <label>{tr("Side menu spacing")}</label>
          <select
            value={settings.sideSpacing ?? "normal"}
            onChange={(e) => updateSettings({ sideSpacing: e.target.value === "normal" ? undefined : (e.target.value as "compact" | "icons") })}
          >
            <option value="normal">{tr("Normal")}</option>
            <option value="compact">{tr("Compact: less space between rows and sections")}</option>
            <option value="icons">{tr("Smallest: also Home, My Day and the rest as a row of icons")}</option>
          </select>
        </div>
        <div className="field-row">
          <label>{tr("Archive, Settings and Help")}</label>
          <select
            value={settings.footMenu ?? "auto"}
            onChange={(e) => updateSettings({ footMenu: e.target.value === "auto" ? undefined : (e.target.value as "on" | "off") })}
          >
            <option value="auto">{tr("In one menu on phones and short screens")}</option>
            <option value="on">{isServer ? tr("Always in one menu, under your name") : tr("Always in one menu")}</option>
            <option value="off">{tr("Always as rows in the side menu")}</option>
          </select>
        </div>
        <div className="field-row">
          <label>{tr("Top bar (phones)")}</label>
          <div className="col">
            {(
              [
                ...(isServer ? [["inbox", tr("Inbox")] as const] : []),
                ["search", tr("Search")],
                ["quickadd", tr("Quick add")],
              ] as const
            ).map(([id, name]) => (
              <label key={id} className="check-row">
                <input
                  type="checkbox"
                  checked={!topHidden(settings).includes(id)}
                  // Saved even when empty, so the side menu's Quick add no longer decides this one.
                  onChange={(e) => updateSettings({ topHidden: toggled(topHidden(settings), id, e.target.checked) })}
                />
                {trx("Show {name}", { name })}
              </label>
            ))}
            <label className="check-row">
              <input type="checkbox" checked={!!settings.topMenu} onChange={(e) => updateSettings({ topMenu: e.target.checked || undefined })} />
              {tr("Put them in one ⋯ menu")}
            </label>
          </div>
        </div>
        {canSetStatusBar() && (
          <div className="field-row">
            <label>{tr("Status bar")}</label>
            <select
              value={settings.statusBar ?? "auto"}
              onChange={(e) => updateSettings({ statusBar: e.target.value === "auto" ? undefined : (e.target.value as "show" | "landscape" | "hide") })}
            >
              <option value="auto">{isUnfoldedIPhone() ? tr("Automatic") : tr("Hide when sideways on phones and foldables")}</option>
              <option value="landscape">{tr("Hide when sideways")}</option>
              <option value="hide">{tr("Always hide")}</option>
              <option value="show">{tr("Always show")}</option>
            </select>
            <span className="muted small">{tr("While it's hidden, swipe down from the top to see it.")}</span>
          </div>
        )}
        <p className="muted small">{tr("Each board also has its own look: open a board and press Customize (or B).")}</p>
      </section>

      <FeaturesPanel />

      <section className="panel" id="set-accessibility">
        <h3>
          <Accessibility size={15} />{" "}{tr("Accessibility")}
        </h3>
        {!isRemote && (
        <>
        <div className="field-row">
          <label>{tr("Zoom")}</label>
          <div className="zoom-control">
            <button className="icon-btn" title={tr("Zoom out (Ctrl −)")} onClick={() => setZoom(settings.zoom - 0.1)}>
              <Minus size={15} />
            </button>
            <ZoomSlider zoom={settings.zoom} onPreview={setZoomDraft} />
            <button className="icon-btn" title={tr("Zoom in (Ctrl +)")} onClick={() => setZoom(settings.zoom + 0.1)}>
              <Plus size={15} />
            </button>
            <span className="zoom-value">{Math.round((zoomDraft ?? settings.zoom) * 100)}%</span>
            {settings.zoom !== 1 && (
              <button className="btn sm ghost" onClick={() => setZoom(1)}>
                {tr("Reset")}
              </button>
            )}
          </div>
        </div>
        <p className="muted small">{tr("Hold Ctrl and scroll, or use Ctrl + / Ctrl − / Ctrl 0, anywhere in the app.")}</p>
        </>
        )}
        <div className="a11y-grid">
          {A11Y_OPTIONS.map((o) => (
            <label key={o.key} className="check-row">
              <input
                type="checkbox"
                checked={settings.a11y[o.key]}
                onChange={(e) => updateSettings({ a11y: { ...settings.a11y, [o.key]: e.target.checked } })}
              />
              <span>
                {o.name}
                <small className="muted">{o.hint}</small>
              </span>
            </label>
          ))}
        </div>
        <label className="check-row">
          <input type="checkbox" checked={settings.wheelSideways !== false} onChange={(e) => updateSettings({ wheelSideways: e.target.checked ? undefined : false })} />
          <span>
            {tr("Mouse wheel scrolls boards sideways")}
            <small className="muted">{tr("Over empty space on a board. Off: the wheel only scrolls up and down; Shift and the wheel still go sideways.")}</small>
          </span>
        </label>
      </section>

      <section className="panel" id="set-people">
        <h3>{tr("People")}</h3>
        <p className="muted small">
          {isServer
            ? tr("Everyone on this server can be assigned tasks. You can also add names of people who don't have an account.")
            : tr("People you can assign tasks to. Click a name to rename it everywhere. \"Me\" is you: it drives My Tasks, Home and reminders.")}
        </p>
        {!isServer && (
        <div className="field-row">
          <label>{tr("Me")}</label>
          <select value={settings.me} onChange={(e) => updateSettings({ me: e.target.value })}>
            <option value="">{tr("(nobody)")}</option>
            {settings.people.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </div>
        )}
        <div className="row wrap gap-sm">
          {settings.people.map((p) => (
            <span key={p} className="chip">
              <Avatar name={p} size={18} />
              <InlineEdit value={p} onSave={(name) => useStore.getState().renamePerson(p, name)} />
              <button
                className="icon-btn tiny"
                aria-label={tr("Remove {name}", { name: p })}
                title={tr("Remove {name}", { name: p })}
                onClick={() => updateSettings({ people: settings.people.filter((x) => x !== p), me: settings.me === p ? "" : settings.me })}
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
        <div className="row gap-sm" style={{ marginTop: 10 }}>
          <input placeholder={tr("Add a person…")} value={person} onChange={(e) => setPerson(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addPerson()} />
          <button className="btn sm" onClick={addPerson}>
            <UserPlus size={14} />{" "}{tr("Add")}
          </button>
        </div>
      </section>

      <NotificationsPanel />

      <section className="panel" id="set-adding">
        <h3>
          <Repeat size={15} />{" "}{tr("Adding tasks")}
        </h3>
        <label className="check-row">
          <input type="checkbox" checked={settings.titleRepeats !== false} onChange={(e) => updateSettings({ titleRepeats: e.target.checked })} />
          {tr("Read repeats in titles")}
        </label>
        <p className="muted small">
          {tr("End a new task's title with a repeat and Zomello sets it: “Water plants every monday”, “Rent monthly on the 1st”, “Standup daily at 9:30 until Dec 20”. Dates and times (“tomorrow 3pm”) are always read. Under the title, × keeps the words as typed.")}
        </p>
      </section>

      <section className="panel" id="set-templates">
        <h3>
          <LayoutTemplate size={15} />{" "}{tr("Card templates")}
        </h3>
        {templates.length === 0 ? (
          <p className="muted small">{tr("Open a card and choose “Save as template”. Templates appear under “+ Add card” and in Quick add.")}</p>
        ) : (
          <ul className="archive-list">
            {templates.map((t) => (
              <li key={t.id}>
                <LayoutTemplate size={15} className="muted" />
                <InlineEdit className="grow" value={t.name} onSave={(name) => updateTemplate(t.id, { name })} />
                <span className="muted small">
                  {trx("{checklistCount} checklist items · {labelsCount} labels", { checklistCount: t.checklist.length, labelsCount: t.labels.length })}
                </span>
                <button className="icon-btn danger" title={tr("Delete template")} onClick={() => deleteTemplate(t.id)}>
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!isServer && !isRemote && <ServersPanel />}
      {isDesktopApp && <DesktopPanel />}
      {isDesktopApp && <DevicesPanel />}

      <section className="panel" id="set-data">
        <h3>{tr("Data")}</h3>
        <p className="muted small">
          {tr("Everything is stored locally at")}{" "}<code>{location}</code>{tr(". Attached files live in an")}{" "}<code>{tr("attachments")}</code>{" "}{tr("folder next to it.")}
        </p>
        <div className="row gap-sm wrap">
          <button className="btn" onClick={() => useStore.getState().navigate({ page: "archive" })} title={tr("Archived boards, buckets and cards: bring them back or delete them")}>
            <Archive size={14} />{" "}{tr("Open the Archive")}
          </button>
          <button className="btn" onClick={doExport}>
            <Download size={14} />{" "}{tr("Export JSON")}
          </button>
          <button className="btn" onClick={() => void exportCalendarFile()} title={tr("Every dated card (not private boards), for Google Calendar, Outlook or Apple Calendar")}>
            <CalendarPlus size={14} />{" "}{tr("Calendar file (.ics)")}
          </button>
          {/* On a shared server a restore would replace other people's boards too. */}
          {!isServer && (
            <button className="btn" onClick={() => fileRef.current?.click()}>
              <Upload size={14} />{" "}{tr("Restore from Zomello JSON")}
            </button>
          )}
          <button className="btn" onClick={() => useStore.getState().setOverlay({ importOpen: true })}>
            <FileUp size={14} />{" "}{tr("Import a board (file, Trello, Planner)")}
          </button>
          {inTauri && (
            <button className="btn" onClick={cleanup} title={tr("Delete stored files no card or board uses any more")}>
              <Eraser size={14} />{" "}{tr("Clean up unused files")}
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) await importJson(await f.text(), f.name);
            }}
          />
        </div>
        {/* On a server, its admin decides this for everyone (Admin > Storage). */}
        {!isServer && (
          <>
            <label className="check-row">
              <input type="checkbox" checked={!settings.keepPhotos} onChange={(e) => updateSettings({ keepPhotos: !e.target.checked })} />
              {tr("Make big photos smaller when they're attached")}
            </label>
            <p className="muted small">{tr("Photos bigger than {n} pixels are saved at that size: still sharp on any screen, and a fraction of the room. Other files are never changed.", { n: 2560 })}</p>
          </>
        )}
        {msg && <p className={`small ${msg.error ? "danger-text" : "ok-text"}`}>{msg.text}</p>}
      </section>

      {inTauri && (
        <section className="panel" id="set-backups">
          <h3>{tr("Automatic backups")}</h3>
          <p className="muted small">{tr("A snapshot is kept every 30 minutes while you work (last 30 kept).")}</p>
          {backups.length === 0 && <p className="muted small">{tr("No backups yet.")}</p>}
          <ul className="archive-list">
            {backups.map((b) => (
              <li key={b.timestamp}>
                <span className="grow">{format(b.timestamp * 1000, "EEE MMM d, yyyy · HH:mm")}</span>
                <span className="muted small">{trx("{n} KB", { n: (b.size / 1024).toFixed(1) })}</span>
                <button
                  className="btn sm"
                  onClick={async () => importJson(await readBackup(b.timestamp), tr("backup from {format}", { format: format(b.timestamp * 1000, "MMM d HH:mm") }))}
                >
                  <RotateCcw size={14} />{" "}{tr("Restore")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <AboutPanel />

      {!isPhoneOrTablet && (
        <section className="panel" id="set-shortcuts">
          <h3>{tr("Keyboard shortcuts")}</h3>
          <ShortcutList />
        </section>
      )}
    </div>
  );
}

/**
 * Zoom slider that only applies on release: dragging just previews the number (zooming the whole
 * window mid-drag would move the slider out from under the pointer). Arrow keys apply on key-up.
 */
function ZoomSlider({ zoom, onPreview }: { zoom: number; onPreview: (z: number | null) => void }) {
  const [draft, setDraft] = useState<number | null>(null);
  const value = draft ?? Math.round(zoom * 100);
  const commit = () => {
    if (draft !== null && draft / 100 !== zoom) setZoom(draft / 100);
    setDraft(null);
    onPreview(null);
  };
  return (
    <input
      type="range"
      min={ZOOM_MIN * 100}
      max={ZOOM_MAX * 100}
      step={10}
      value={value}
      aria-label={tr("Zoom level")}
      aria-valuetext={`${value}%`}
      onChange={(e) => {
        setDraft(+e.target.value);
        onPreview(+e.target.value / 100);
      }}
      onPointerUp={commit}
      onKeyUp={commit}
      onBlur={commit}
    />
  );
}

/** Version and credits, plus three little beat pads (they sing; there may be a song in them). */
/** About > Problem log: errors and crashes this device noted, to copy or save for a bug report. */
function LogRow() {
  const [lines, setLines] = useState<number | null>(null);
  useEffect(() => void readLog().then((t) => setLines(t.split("\n").filter(Boolean).length)), []);
  const { toast } = useStore.getState();
  const withLog = async (use: (text: string) => Promise<unknown>) => {
    const text = await readLog();
    if (!text) return toast(tr("The log is empty: nothing has gone wrong on this device."));
    await use(tr("Zomello {__APP_VERSION__} log\n\n{text}", { __APP_VERSION__, text }));
  };
  return (
    <p className="muted small about-log">
      {tr("Problem log")}{lines !== null && (lines === 1 ? tr(": 1 line") : tr(": {lines} lines", { lines }))}{tr(", kept on this device only.")}{" "}
      <button className="btn ghost sm" onClick={() => void withLog((t) => copyText(t, tr("Log copied")))}>
        {tr("Copy")}
      </button>
      <button
        className="btn ghost sm"
        onClick={() =>
          void withLog(async (t) => {
            const saved = await exportFile(t, `zomello-log-${format(new Date(), "yyyy-MM-dd")}.txt`);
            if (saved) toast(tr("Saved {saved}", { saved }));
          }).catch(() => toast(tr("Couldn't save the log.")))
        }
      >
        {tr("Save")}
      </button>
      {!!lines && (
        <button
          className="btn ghost sm"
          onClick={async () => {
            if (!(await ask(tr("Clear the problem log?"), { okText: tr("Clear"), danger: true }))) return;
            await clearLog();
            setLines(0);
          }}
        >
          {tr("Clear")}
        </button>
      )}
    </p>
  );
}

/** About: hear about new versions (only on copies from GitHub; see updates.ts). */
function UpdateRow() {
  const on = useStore((s) => s.data.settings.checkUpdates !== false);
  const skipped = useStore((s) => s.data.settings.skippedVersion);
  const later = useStore((s) => s.data.settings.installOnQuit !== false);
  const { latest, checking, failed, canInstall, progress, ready } = useUpdates();
  useUpdates((u) => u.kind); // the right download link once it's known
  if (!canCheckUpdates()) return null;
  const { updateSettings } = useStore.getState();
  const newer = updateAvailable(latest) ? latest : null;
  return (
    <div className="update-row">
      <label className="check-row small">
        <input type="checkbox" checked={on} onChange={(e) => updateSettings({ checkUpdates: e.target.checked })} />
        {isServer ? tr("Tell me when there's a new version of Zomello Server") : tr("Tell me when there's a new version")}
      </label>
      <small className="muted">
        {tr("Zomello asks GitHub once a day. Nothing about you or your boards is sent; GitHub sees your internet address, like any website.")}
      </small>
      {on && canInstall && (
        <label className="check-row small">
          <input type="checkbox" checked={later} onChange={(e) => updateSettings({ installOnQuit: e.target.checked })} />
          {tr("Download new versions by themselves and install them when I quit Zomello")}
        </label>
      )}
      {on && newer && (newer.headline || !!newer.highlights?.length) && (
        <div className="update-notes small">
          {newer.headline && <span>{newer.headline}</span>}
          {!!newer.highlights?.length && (
            <ul>
              {newer.highlights.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {on && (
        <div className="row gap-sm wrap small">
          {newer ? (
            <>
              <b className="update-new">
                {ready && later ? tr("Zomello {version} is downloaded. It's installed when you quit Zomello.", { version: newer.version }) : tr("Zomello {version} is out.", { version: newer.version })}
              </b>
              {ready ? (
                <button className="btn sm primary" onClick={() => void applyUpdate()}>
                  {later ? tr("Restart now") : tr("Restart to update")}
                </button>
              ) : canInstall ? (
                <>
                  <button className="btn sm primary" disabled={progress !== null} onClick={() => void downloadUpdate()}>
                    {progress !== null ? tr("Downloading… {percent}%", { percent: progress }) : tr("Update now")}
                  </button>
                  <button className="btn ghost sm" onClick={() => openRelease(newer.url)}>
                    {tr("See what's new")}
                  </button>
                </>
              ) : isServer ? (
                <button className="btn sm primary" onClick={() => openRelease(newer.url)}>
                  {tr("How to update")}
                </button>
              ) : (
                <>
                  <button className="btn sm primary" onClick={downloadAction(newer).run}>
                    {fileFor(newer) ? downloadAction(newer).label : tr("Download")}
                  </button>
                  {fileFor(newer) && (
                    <button className="btn ghost sm" onClick={() => openRelease(newer.url)}>
                      {tr("See what's new")}
                    </button>
                  )}
                </>
              )}
              {skipped !== newer.version && (
                <button className="btn ghost sm" onClick={() => updateSettings({ skippedVersion: newer.version })}>
                  {tr("Skip this version")}
                </button>
              )}
            </>
          ) : (
            <span className="muted">
              {checking ? tr("Checking…") : failed ? tr("Couldn't reach GitHub. It tries again later.") : latest ? tr("You have the newest version.") : null}
            </span>
          )}
          {!newer && (
            <button className="btn ghost sm" disabled={checking} onClick={() => void checkForUpdate()}>
              {tr("Check now")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function AboutPanel() {
  const [hit, setHit] = useState<Vowel | null>(null);
  const [bop, setBop] = useState(0);
  useEffect(() => void preloadPads(), []);
  const pads: { v: Vowel; title: string }[] = [
    { v: "O", title: tr("Pad 1") },
    { v: "I", title: tr("Pad 2") },
    { v: "A", title: tr("Pad 3") },
  ];
  return (
    <section className="panel" id="set-about">
      <h3>{tr("About Zomello")}</h3>
      <div className="about-row">
        {/* Bops along while the notes are right. */}
        <span key={bop} className={bop ? "about-logo bop" : "about-logo"}>
          <LogoMark size={44} />
        </span>
        <div>
          <p>
            <b>{tr("Zomello")}</b> {__APP_VERSION__}{" "}
            <button className="btn ghost sm" onClick={openWhatsNew}>
              {tr("What's new")}
            </button>
          </p>
          <UpdateRow />
          <p className="muted small">{tr("Boards, tasks & planning, kept on your own computer. Made by ZomBeatz Media.")}</p>
          <p className="muted small">
            {tr("Free and open source under the MIT license.")}{" "}
            <a href="https://github.com/ZomBeatz/Zomello" onClick={(e) => (e.preventDefault(), void openExternal("https://github.com/ZomBeatz/Zomello"))}>
              {tr("See the code")}
            </a>
          </p>
          <DiscordCard compact />
          <LogRow />
        </div>
        <div className="beat-pads" aria-label={tr("Beat pads")}>
          {pads.map((p) => (
            <button
              key={p.v}
              className={`beat-pad ${hit === p.v ? "hit" : ""}`}
              title={p.title}
              aria-label={tr("Beat pad: {title}", { title: p.title })}
              onClick={() => {
                setHit(p.v);
                setTimeout(() => setHit(null), 120);
                const r = padPressed(p.v);
                setBop(r.streak > 1 && !r.done ? (n) => n + 1 : 0);
              }}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

/** Settings > Features: start simple and turn on more as you need it. Nothing is deleted by turning a group off. */
function FeaturesPanel() {
  const settings = useStore((s) => s.data.settings);
  const { updateSettings } = useStore.getState();
  const preset = currentPreset(settings);
  return (
    <section className="panel" id="set-features">
      <h3>
        <Blocks size={15} />{" "}{tr("Features")}
      </h3>
      <p className="muted small">
        {tr("Choose how much Zomello shows. Turning something off only hides its buttons and menus: nothing is deleted, and a card that already uses it still shows it.")}
      </p>
      <div className="seg feature-presets" role="group" aria-label={tr("Feature presets")}>
        {(Object.keys(PRESETS) as Preset[]).map((p) => (
          <button key={p} className={preset === p ? "active" : ""} aria-pressed={preset === p} title={PRESETS[p].what} onClick={() => updateSettings({ features: presetFeatures(p) })}>
            {PRESETS[p].name}
          </button>
        ))}
        {!preset && <span className="muted small feature-custom">{tr("Your own mix")}</span>}
      </div>
      <p className="muted small">{preset ? PRESETS[preset].what : tr("Some groups on, some off.")}</p>
      {FEATURE_GROUPS.map((g) => (
      <div key={g.id} className="feature-group" role="group" aria-label={g.name}>
      <h4>{g.name}</h4>
      <div className="feature-list">
        {FEATURES.filter((f) => f.group === g.id).map((f) => (
          <label key={f.id} className="check-row feature-row">
            <input
              type="checkbox"
              checked={featureOn(settings, f.id)}
              onChange={(e) => updateSettings({ features: { ...settings.features, [f.id]: e.target.checked } })}
            />
            <span>
              <b>{f.name}</b>
              <small className="muted">{f.what}</small>
            </span>
          </label>
        ))}
      </div>
      </div>
      ))}
    </section>
  );
}
