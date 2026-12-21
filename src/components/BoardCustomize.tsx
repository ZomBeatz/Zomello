import { colorName } from "../colorName";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ImagePlus, Plus, Trash2, X } from "lucide-react";
import type { BadgeKey, BadgeMode, Board, BoardDisplay, CalendarFeed, CardSection, FieldDef, FieldType } from "../types";
import { useStore } from "../store";
import { loadFeed } from "../calendarFeeds";
import { boardCategories, plural, BOARD_EMOJIS, GRADIENTS, isImage, PALETTE, uid } from "../utils";
import { storedSrc, storeFile, storeFromPath } from "../storage";
import { registerDropZone } from "../fileDrop";
import { sectionOffered, useFeature } from "../features";
import { PrioritiesEditor } from "./PrioritiesEditor";
import { ask, ColorPicker, Modal, Popover, useSaveOnUnmount } from "./ui";
import { tr, trx } from "../i18n";

export const BADGES: { key: BadgeKey; name: string; icon: string; full: string }[] = [
  { key: "dates", name: tr("Dates"), icon: "Due date", full: tr("Dates + “in 3 days / 2 days late” + repeat rule") },
  { key: "priority", name: tr("Priority"), icon: "Colored flag", full: tr("Named badge (Urgent, Important…)") },
  { key: "checklist", name: tr("Checklist"), icon: "Count (2/5)", full: tr("The items, tickable right on the card") },
  { key: "assignees", name: tr("Assigned to"), icon: "Avatars", full: tr("Avatars with names") },
  { key: "description", name: tr("Description"), icon: "Icon", full: tr("First lines of the description") },
  { key: "notes", name: tr("Comments"), icon: "Count", full: tr("Latest comment") },
  { key: "links", name: tr("Linked tasks"), icon: "Count", full: tr("Linked task names") },
  { key: "attachments", name: tr("Files & links"), icon: "Count", full: tr("File names") },
  { key: "images", name: tr("Pictures"), icon: "Count", full: tr("Small previews of the card's pictures") },
  { key: "time", name: tr("Time tracked"), icon: "Total", full: tr("Total / estimate") },
  { key: "creator", name: tr("Created by"), icon: "Face", full: tr("Face and name of who made the card") },
];

export const SECTIONS: { key: CardSection; name: string }[] = [
  { key: "assignees", name: tr("Assigned to") },
  { key: "labels", name: tr("Labels") },
  { key: "fields", name: tr("Custom fields") },
  { key: "description", name: tr("Description") },
  { key: "checklist", name: tr("Checklist") },
  { key: "links", name: tr("Linked tasks") },
  { key: "files", name: tr("Files & links") },
  { key: "notes", name: tr("Comments") },
  { key: "activity", name: tr("Activity") },
  { key: "progress", name: tr("Progress") },
  { key: "priority", name: tr("Priority") },
  { key: "startDate", name: tr("Start date") },
  { key: "dueDate", name: tr("Due date") },
  { key: "reminder", name: tr("Reminder") },
  { key: "repeat", name: tr("Repeat") },
  { key: "time", name: tr("Time & focus") },
  { key: "cover", name: tr("Cover") },
  { key: "moveBoard", name: tr("Move to board") },
];

const FIELD_TYPES: { id: FieldType; name: string }[] = [
  { id: "text", name: tr("Text") },
  { id: "number", name: "Number" },
  { id: "select", name: tr("Dropdown") },
  { id: "checkbox", name: tr("Checkbox") },
  { id: "date", name: "Date" },
  { id: "url", name: tr("Link") },
];

const BG_COLORS = ["#1e293b", "#0f172a", "#164e63", "#14532d", "#4c1d95", "#7c2d12", "#831843", "#334155"];

/** CSS background for a board, or undefined for the default. */
export function boardBackground(b: Board): string | undefined {
  const bg = b.background;
  if (bg.type === "color" || bg.type === "gradient") return bg.value;
  if (bg.type === "image") return `center / cover no-repeat url("${storedSrc(bg.value)}")`;
  return undefined;
}

export function BoardCustomize({ board }: { board: Board }) {
  const looks = useFeature("looks");
  const fields = useFeature("fields");
  const features = useStore((s) => s.data.settings.features);
  const updateBoard = useStore((s) => s.updateBoard);
  const close = () => useStore.getState().setOverlay({ customizeBoardId: null });
  const set = (patch: Partial<Board>) => updateBoard(board.id, patch);
  const setDisplay = (patch: Partial<BoardDisplay>) => set({ display: { ...board.display, ...patch } });
  const fileRef = useRef<HTMLInputElement>(null);
  const bg = board.background;

  // Images dragged onto the Background section (handled by the app-wide drop handler).
  useEffect(
    () =>
      registerDropZone("board-background", ({ files, paths }) => {
        if (files[0]) return void useImage(files[0]);
        const path = paths[0];
        if (!path) return;
        if (!isImage(path)) return useStore.getState().toast(tr("That isn't an image."));
        storeFromPath(path).then(
          (r) => set({ background: { type: "image", value: r.rel } }),
          (err) => useStore.getState().toast(tr("Couldn't use that image: {err}", { err })),
        );
      }),
  );

  const useImage = async (f: File) => {
    if (!isImage(f.name, f.type)) return useStore.getState().toast(tr("That isn't an image."));
    try {
      set({ background: { type: "image", value: await storeFile(f) } });
    } catch (err) {
      useStore.getState().toast(tr("Couldn't use that image: {err}", { err }));
    }
  };

  return (
    <Modal onClose={close} width={680} className="customize">
      <header className="customize-head">
        <h2>{trx("Customize “{title}”", { title: board.title })}</h2>
        <button className="icon-btn" title={tr("Close")} aria-label={tr("Close")} onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="customize-body">
        <section>
          <h4>{tr("Icon")}</h4>
          <div className="emoji-grid">
            <button className={!board.icon ? "sel" : ""} onClick={() => set({ icon: null })} title={tr("No icon")}>
              <X size={14} />
            </button>
            {BOARD_EMOJIS.map((e) => (
              <button key={e} className={board.icon === e ? "sel" : ""} onClick={() => set({ icon: e })}>
                {e}
              </button>
            ))}
            <input
              className="emoji-input"
              placeholder={tr("Any emoji")}
              maxLength={4}
              onChange={(e) => e.target.value.trim() && set({ icon: e.target.value.trim() })}
            />
          </div>
        </section>

        <section>
          <h4>{tr("About this board")}</h4>
          <p className="muted small">
            {tr("A few lines of context: what the board is for, the project, where things live. Included in every AI prompt and export from this board, so you don't have to re-explain it.")}
          </p>
          <AboutBoard board={board} />
        </section>

        <section>
          <h4>{tr("Calendars")}</h4>
          <p className="muted small">
            {tr("Show events from Google Calendar (or any calendar with an iCal link) in this board's Calendar view. In Google Calendar: Settings → your calendar → Integrate calendar →")}{" "}<b>{tr("Secret address in iCal format")}</b>{tr(". Outlook and Apple Calendar have an ICS / iCal link too. Events are read-only and refresh every 15 minutes.")}
          </p>
          <CalendarFeeds board={board} />
        </section>

        <section>
          <h4>{tr("Category")}</h4>
          <p className="muted small">{tr("Optional. Boards in the same category are grouped in the sidebar and on Home.")}</p>
          <CategoryField board={board} />
        </section>

        <section>
          <h4>{tr("Board color")}</h4>
          <p className="muted small">{tr("Used for the column tops, sidebar dot and charts.")}</p>
          <ColorPicker value={board.color} onChange={(color) => set({ color: color ?? PALETTE[6] })} />
        </section>

        {(looks || bg.type !== "none") && (
        <section data-file-drop="board-background">
          <h4>{tr("Background")}</h4>
          <p className="muted small">{tr("Pick one, upload an image, or drop an image here.")}</p>
          <div className="bg-grid">
            <button className={`bg-swatch none ${bg.type === "none" ? "sel" : ""}`} onClick={() => set({ background: { type: "none" } })}>
              {tr("Default")}
            </button>
            {GRADIENTS.map((g) => (
              <button
                key={g}
                className={`bg-swatch ${bg.type === "gradient" && bg.value === g ? "sel" : ""}`}
                style={{ background: g }}
                aria-label={tr("Gradient")}
                aria-pressed={bg.type === "gradient" && bg.value === g}
                onClick={() => set({ background: { type: "gradient", value: g } })}
              />
            ))}
            {BG_COLORS.map((c) => (
              <button
                key={c}
                className={`bg-swatch ${bg.type === "color" && bg.value === c ? "sel" : ""}`}
                style={{ background: c }}
                aria-label={colorName(c)}
                aria-pressed={bg.type === "color" && bg.value === c}
                onClick={() => set({ background: { type: "color", value: c } })}
              />
            ))}
            <label className="bg-swatch custom" title={tr("Pick any color")}>
              <input
                type="color"
                aria-label={tr("Pick any color")}
                value={bg.type === "color" ? bg.value : "#1e293b"}
                onChange={(e) => set({ background: { type: "color", value: e.target.value } })}
              />
            </label>
            <button
              className={`bg-swatch upload ${bg.type === "image" ? "sel" : ""}`}
              style={bg.type === "image" ? { background: boardBackground(board) } : undefined}
              onClick={() => fileRef.current?.click()}
              title={tr("Upload an image")}
            >
              {bg.type !== "image" && <ImagePlus size={18} />}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void useImage(f);
              }}
            />
          </div>
        </section>
        )}

        {bg.type !== "none" && (
          <section>
            <h4>{tr("Background effects")}</h4>
            {bg.type === "image" && (
              <div className="field-row">
                <label>{tr("Blur")}</label>
                <div className="slider-row">
                  <input
                    type="range"
                    min={0}
                    max={30}
                    step={1}
                    value={board.backgroundFx.blur}
                    aria-label={tr("Background blur")}
                    onChange={(e) => set({ backgroundFx: { ...board.backgroundFx, blur: +e.target.value } })}
                  />
                  <span className="slider-value">{board.backgroundFx.blur ? `${board.backgroundFx.blur}px` : tr("Off")}</span>
                </div>
              </div>
            )}
            <div className="field-row">
              <label>{tr("Dim")}</label>
              <div className="slider-row">
                <input
                  type="range"
                  min={0}
                  max={80}
                  step={5}
                  value={board.backgroundFx.dim}
                  aria-label={tr("Background dimming")}
                  onChange={(e) => set({ backgroundFx: { ...board.backgroundFx, dim: +e.target.value } })}
                />
                <span className="slider-value">{board.backgroundFx.dim ? `${board.backgroundFx.dim}%` : tr("Off")}</span>
              </div>
            </div>
            {(board.backgroundFx.blur > 0 || board.backgroundFx.dim > 0) && (
              <button className="btn sm ghost" onClick={() => set({ backgroundFx: { blur: 0, dim: 0 } })}>
                {tr("Reset effects")}
              </button>
            )}
          </section>
        )}

        <section>
          <h4>{tr("Layout")}</h4>
          <div className="field-row">
            <label>{tr("Column width")}</label>
            <div className="seg">
              {(["narrow", "normal", "wide"] as const).map((w) => (
                <button key={w} className={board.display.columnWidth === w ? "active" : ""} onClick={() => setDisplay({ columnWidth: w })}>
                  {tr(w[0].toUpperCase() + w.slice(1))}
                </button>
              ))}
            </div>
          </div>
          <div className="field-row">
            <label>{tr("Labels on cards")}</label>
            <div className="seg">
              <button className={board.display.labelStyle === "text" ? "active" : ""} onClick={() => setDisplay({ labelStyle: "text" })}>
                {tr("Named pills")}
              </button>
              <button className={board.display.labelStyle === "bar" ? "active" : ""} onClick={() => setDisplay({ labelStyle: "bar" })}>
                {tr("Color bars")}
              </button>
            </div>
          </div>
          <label className="check-row">
            <input type="checkbox" checked={board.display.compact} onChange={(e) => setDisplay({ compact: e.target.checked })} />
            {tr("Compact cards (tighter spacing, smaller text)")}
          </label>
        </section>

        <section>
          <h4>{tr("Show on cards")}</h4>
          <p className="muted small">{tr("What each card on the board shows. “Icon” is compact; “Details” shows the actual information.")}</p>
          <div className="badge-modes">
            {BADGES.map((b) => {
              const now = board.display.badges[b.key] ?? "off";
              return (
              <div key={b.key} className="badge-mode-row">
                <span className="grow">
                  {b.name}
                  <small className="muted">
                    {now === "full" ? b.full : now === "icon" ? b.icon : tr("Hidden")}
                  </small>
                </span>
                <div className="seg">
                  {(["off", "icon", "full"] as BadgeMode[]).map((m) => (
                    <button
                      key={m}
                      className={now === m ? "active" : ""}
                      onClick={() => setDisplay({ badges: { ...board.display.badges, [b.key]: m } })}
                    >
                      {m === "off" ? tr("Hidden") : m === "icon" ? tr("Icon") : tr("Details")}
                    </button>
                  ))}
                </div>
              </div>
              );
            })}
          </div>
          <label className="check-row">
            <input type="checkbox" checked={!!board.display.hideChecked} onChange={(e) => setDisplay({ hideChecked: e.target.checked })} />
            {tr("Hide ticked checklist items on cards")}
            <small className="muted">{tr("(when Checklist shows Details)")}</small>
          </label>
          <label className="check-row">
            {tr("Checklist items shown on a card")}
            <select
              value={board.display.checklistMax ?? 6}
              onChange={(e) => setDisplay({ checklistMax: Number(e.target.value) })}
            >
              {[3, 6, 10, 15, 25].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
              <option value={0}>{tr("All")}</option>
            </select>
          </label>
        </section>

        {(fields || board.fields.length > 0) && <FieldsEditor board={board} />}

        <PrioritiesEditor board={board} />

        <section id="customize-card-parts">
          <h4>{tr("Card details window")}</h4>
          <p className="muted small">{tr("Hide parts of the card window you don't use on this board. Nothing is deleted; tick it again to bring it back.")}</p>
          <div className="badge-grid">
            {SECTIONS.filter((sct) => sectionOffered({ features }, board.hiddenSections, sct.key)).map((sct) => (
              <label key={sct.key} className="check-row">
                <input
                  type="checkbox"
                  checked={!board.hiddenSections.includes(sct.key)}
                  onChange={(e) =>
                    set({
                      hiddenSections: e.target.checked
                        ? board.hiddenSections.filter((x) => x !== sct.key)
                        : [...board.hiddenSections, sct.key],
                    })
                  }
                />
                {sct.name}
              </label>
            ))}
          </div>
        </section>

        <section>
          <h4>{tr("Card aging")}</h4>
          <label className="check-row">
            <input type="checkbox" checked={board.display.aging} onChange={(e) => setDisplay({ aging: e.target.checked })} />
            {tr("Fade cards nobody has touched in a while")}
          </label>
          <p className="muted small">
            {tr("Unfinished cards slowly fade after 1, 2 and 4 weeks without any change, so stale work stands out. Editing, moving or commenting on a card makes it fresh again.")}
          </p>
        </section>
      </div>
    </Modal>
  );
}

function FieldsEditor({ board }: { board: Board }) {
  const updateBoard = useStore((s) => s.updateBoard);
  const setFields = (fields: FieldDef[]) => updateBoard(board.id, { fields });
  const patch = (id: string, p: Partial<FieldDef>) => setFields(board.fields.map((f) => (f.id === id ? { ...f, ...p } : f)));
  const move = (i: number, d: -1 | 1) => {
    const arr = [...board.fields];
    [arr[i], arr[i + d]] = [arr[i + d], arr[i]];
    setFields(arr);
  };
  return (
    <section>
      <h4>{tr("Custom fields")}</h4>
      <p className="muted small">{tr("Extra information every card on this board can have, for example Client, Cost, Version, Approved.")}</p>
      <div className="fields-editor">
        {board.fields.map((f, i) => (
          <div key={f.id} className="field-def">
            <div className="row gap-sm">
              <input className="grow" value={f.name} placeholder={tr("Field name")} onChange={(e) => patch(f.id, { name: e.target.value })} />
              <select value={f.type} onChange={(e) => patch(f.id, { type: e.target.value as FieldType })}>
                {FIELD_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <label className="check-row small" title={tr("Show this field on cards in the board")}>
                <input type="checkbox" checked={f.showOnCard} onChange={(e) => patch(f.id, { showOnCard: e.target.checked })} />
                {tr("On card")}
              </label>
              <button className="icon-btn tiny" disabled={i === 0} onClick={() => move(i, -1)} title={tr("Move up")}>
                <ArrowUp size={13} />
              </button>
              <button className="icon-btn tiny" disabled={i === board.fields.length - 1} onClick={() => move(i, 1)} title={tr("Move down")}>
                <ArrowDown size={13} />
              </button>
              <button
                className="icon-btn tiny danger"
                title={tr("Delete field")}
                onClick={async () => {
                  if (await ask(tr("Delete the field \"{name}\"? Values on cards are kept hidden, and Ctrl+Z brings it back.", { name: f.name }), { okText: "Delete", danger: true }))
                    setFields(board.fields.filter((x) => x.id !== f.id));
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
            {f.type === "select" && (
              <div className="field-options">
                {f.options.map((o) => (
                  <span key={o.id} className="field-option" style={{ borderColor: o.color }}>
                    <input
                      type="color"
                      value={o.color}
                      onChange={(e) => patch(f.id, { options: f.options.map((x) => (x.id === o.id ? { ...x, color: e.target.value } : x)) })}
                    />
                    <input
                      value={o.label}
                      onChange={(e) => patch(f.id, { options: f.options.map((x) => (x.id === o.id ? { ...x, label: e.target.value } : x)) })}
                    />
                    <button className="icon-btn tiny" title={tr("Remove this choice")} aria-label={tr("Remove this choice")} onClick={() => patch(f.id, { options: f.options.filter((x) => x.id !== o.id) })}>
                      <X size={11} />
                    </button>
                  </span>
                ))}
                <button
                  className="btn sm ghost"
                  onClick={() =>
                    patch(f.id, {
                      options: [...f.options, { id: uid(), label: tr("Option {n}", { n: f.options.length + 1 }), color: PALETTE[f.options.length % PALETTE.length] }],
                    })
                  }
                >
                  <Plus size={12} />{" "}{tr("Option")}
                </button>
              </div>
            )}
          </div>
        ))}
        <button
          className="btn sm"
          onClick={() => setFields([...board.fields, { id: uid(), name: tr("New field"), type: "text", options: [], showOnCard: true }])}
        >
          <Plus size={13} />{" "}{tr("Add field")}
        </button>
      </div>
    </section>
  );
}

/** The board's description; saved as you leave the box, or when the window closes. */
function AboutBoard({ board }: { board: Board }) {
  const [text, setText] = useState(board.description);
  const save = () => {
    const cur = useStore.getState().data.boards[board.id];
    if (cur && text !== cur.description) useStore.getState().updateBoard(board.id, { description: text });
  };
  useSaveOnUnmount(save);
  return (
    <textarea
      rows={3}
      className="about-board"
      placeholder={tr("e.g. Zomello is my Tauri + React task app, code in ~/projects/zomello. Bugs go in Bugs, ideas in Brainstorm.")}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
    />
  );
}

function CategoryField({ board }: { board: Board }) {
  const boards = useStore((s) => s.data.boards);
  const [text, setText] = useState(board.category ?? "");
  const save = () => {
    const cur = useStore.getState().data.boards[board.id];
    if (cur && (text.trim() || null) !== (cur.category ?? null)) useStore.getState().setBoardCategory(board.id, text);
  };
  useSaveOnUnmount(save);
  return (
    <>
      <input
        list="board-categories"
        placeholder={tr("None, e.g. Work")}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
      />
      <datalist id="board-categories">
        {boardCategories(Object.values(boards), useStore.getState().data.settings.sections).map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
    </>
  );
}

function CalendarFeeds({ board }: { board: Board }) {
  const feeds = board.calendarFeeds ?? [];
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const save = (next: CalendarFeed[]) => useStore.getState().updateBoard(board.id, { calendarFeeds: next });

  const add = async () => {
    const u = url.trim();
    if (!/^(https?|webcal):\/\//i.test(u)) return setStatus({ text: tr("Paste the calendar's iCal address (it starts with https:// or webcal://)."), error: true });
    const feed: CalendarFeed = { id: uid(), name: name.trim() || tr("Calendar"), url: u, color: PALETTE[(feeds.length + 3) % PALETTE.length], show: true };
    setStatus({ text: tr("Checking the calendar…") });
    try {
      const events = await loadFeed(board.id, feed, true);
      save([...feeds, feed]);
      setName("");
      setUrl("");
      setStatus({ text: tr("Added “{name}” ({count}). Open the Calendar view to see them.", { name: feed.name, count: plural(events.length, "event") }) });
    } catch (e) {
      setStatus({ text: tr("Couldn't load that calendar: {e}", { e }), error: true });
    }
  };

  return (
    <div className="feeds">
      {feeds.map((f) => (
        <div key={f.id} className="feed-row">
          <Popover trigger={(_, t) => <button className="swatch" style={{ background: f.color }} title={tr("Color")} aria-label={tr("Color")} onClick={t} />}>
            {(close) => (
              <div className="menu">
                <ColorPicker
                  value={f.color}
                  onChange={(color) => {
                    save(feeds.map((x) => (x.id === f.id ? { ...x, color: color ?? x.color } : x)));
                    close();
                  }}
                />
              </div>
            )}
          </Popover>
          <input
            className="feed-name"
            defaultValue={f.name}
            onBlur={(e) => e.target.value.trim() && save(feeds.map((x) => (x.id === f.id ? { ...x, name: e.target.value.trim() } : x)))}
          />
          <label className="check-row small" title={tr("Show this calendar's events")}>
            <input type="checkbox" checked={f.show !== false} onChange={(e) => save(feeds.map((x) => (x.id === f.id ? { ...x, show: e.target.checked } : x)))} />
            {tr("Show")}
          </label>
          <button className="icon-btn tiny" title={tr("Remove this calendar")} aria-label={tr("Remove this calendar")} onClick={() => save(feeds.filter((x) => x.id !== f.id))}>
            <X size={13} />
          </button>
        </div>
      ))}
      <form
        className="feed-add"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input placeholder={tr("Name, e.g. Family")} value={name} onChange={(e) => setName(e.target.value)} />
        <input className="grow" placeholder={"https://calendar.google.com/calendar/ical/…/basic.ics"} value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
        <button className="btn sm" type="submit" disabled={!url.trim()}>
          <Plus size={14} />{" "}{tr("Add calendar")}
        </button>
      </form>
      {status && <p className={`small ${status.error ? "danger-text" : "muted"}`}>{status.text}</p>}
    </div>
  );
}
